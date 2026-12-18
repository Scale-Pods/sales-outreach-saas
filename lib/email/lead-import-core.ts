/**
 * Imports a batch of leads into one workspace: checks emails, skips blocked
 * addresses, enforces the plan's lead limit and merges with stored leads.
 * Used by the dashboard import (session) and the public API (API key).
 */
import { enforceLeadQuotaBeforeInsert, getWorkspaceLeadQuotaStatus } from '@/lib/email/quotas';
import { acquireLeadImportLock, releaseLeadImportLock, leadImportMayProceed, LEAD_IMPORT_BUSY_MESSAGE } from '@/lib/email/lead-import-lock';
import { findActiveSuppressions } from '@/lib/email/suppression';
import { MAX_CUSTOM_VARIABLES } from '@/lib/email/lead-importer';
import { mergeWithStoredLeads, upsertLeadRows } from '@/lib/email/lead-merge';
import { withLeadLocationFields } from '@/lib/email/lead-timezone';
import { queryInChunks, writeInChunks } from '@/lib/email/chunked-supabase';

export type LeadImportOutcome = { status: number; body: Record<string, any> };

/** A text field from an import row; numbers are kept as text, anything else is dropped. */
function textField(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  return value.trim() || null;
}

const reply = (body: Record<string, any>, status = 200): LeadImportOutcome => ({ status, body });

export async function importLeadsIntoWorkspace(
  supabase: any,
  workspaceId: string,
  rawLeads: any[]
): Promise<LeadImportOutcome> {
  const MAX_CUSTOM_VARS_BYTES = 8192;
  const submittedCustomKeys = new Set<string>();
  for (const item of rawLeads) {
    if (item && typeof item.custom_variables === 'object' && item.custom_variables) {
      if (Buffer.byteLength(JSON.stringify(item.custom_variables), 'utf8') > MAX_CUSTOM_VARS_BYTES) {
        return reply(
          {
            success: false,
            error: 'Lead custom_variables exceeds 8 KB maximum serialized size limit.',
          },
          400
        );
      }
      for (const [k, val] of Object.entries(item.custom_variables)) {
        if (k) submittedCustomKeys.add(k);
        if (typeof val === 'string' && val.length > 500) {
          item.custom_variables[k] = `${val.slice(0, 497)}...`;
        }
      }
    }
  }
  if (submittedCustomKeys.size > MAX_CUSTOM_VARIABLES) {
    return reply(
      {
        success: false,
        error: `Maximum of ${MAX_CUSTOM_VARIABLES} custom variables allowed per import (received ${submittedCustomKeys.size}).`,
      },
      400
    );
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const validLeadsMap = new Map<string, any>();
  let invalidCount = 0;

  for (const item of rawLeads) {
    const email = typeof item?.email === 'string' ? item.email.toLowerCase().trim() : '';
    if (!email || !emailRegex.test(email)) {
      invalidCount++;
      continue;
    }
    if (!validLeadsMap.has(email)) {
      validLeadsMap.set(email, withLeadLocationFields({
        workspace_id: workspaceId,
        email,
        first_name: textField(item.first_name),
        last_name: textField(item.last_name),
        company: textField(item.company),
        phone: textField(item.phone),
        job_title: textField(item.job_title),
        website: textField(item.website),
        custom_fields:
          typeof item.custom_fields === 'object' && item.custom_fields ? item.custom_fields : {},
        custom_variables:
          typeof item.custom_variables === 'object' && item.custom_variables
            ? item.custom_variables
            : {},
      }, item));
    }
  }

  const normalizedLeads = Array.from(validLeadsMap.values());
  if (normalizedLeads.length === 0) {
    return reply(
      { success: false, error: 'No valid email addresses found', invalid: invalidCount },
      400
    );
  }

  const lookupKeys = Array.from(
    new Set(
      normalizedLeads.flatMap((l) => {
        const domain = l.email.split('@')[1] || '';
        return domain ? [l.email, domain] : [l.email];
      })
    )
  );
  const blocklistRows = await queryInChunks(
    lookupKeys,
    async (chunk) => findActiveSuppressions(supabase, workspaceId, chunk),
    { chunkSize: 200, concurrency: 4 }
  );
  const blockedValues = new Set(
    blocklistRows.map((b: any) => String(b.value || '').toLowerCase().trim())
  );

  const nonBlockedLeads = normalizedLeads.filter((l) => {
    const domain = l.email.split('@')[1] || '';
    return !blockedValues.has(l.email) && !blockedValues.has(domain);
  });
  const blockedCount = normalizedLeads.length - nonBlockedLeads.length;

  // One import at a time per workspace, so two imports can't both use the same free slots.
  const importLock = await acquireLeadImportLock(workspaceId);
  if (!leadImportMayProceed(importLock)) {
    return reply(
      { success: false, error: LEAD_IMPORT_BUSY_MESSAGE, code: 'LEAD_IMPORT_BUSY' },
      409
    );
  }
  let quotaCheck: Awaited<ReturnType<typeof enforceLeadQuotaBeforeInsert>>;
  let leadIds: string[] = [];
  try {
    quotaCheck = await enforceLeadQuotaBeforeInsert(
      workspaceId,
      nonBlockedLeads.map((l) => l.email)
    );
    if (!quotaCheck.allowed) {
      return reply(
        {
          success: false,
          error: quotaCheck.error,
          code: 'LEAD_QUOTA_EXCEEDED',
          current_leads: quotaCheck.current_leads,
          max_leads: quotaCheck.max_leads,
          remaining_leads: quotaCheck.remaining_leads,
          attempted_new_leads: quotaCheck.attempted_new_leads,
        },
        400
      );
    }

    if (nonBlockedLeads.length > 0) {
      // Empty cells in the file must not blank out what's already stored.
      const rowsToWrite = await mergeWithStoredLeads(supabase, workspaceId, nonBlockedLeads);
      await writeInChunks(
        rowsToWrite,
        async (chunk) => {
          await upsertLeadRows(supabase, chunk);
        },
        { chunkSize: 500, concurrency: 2 }
      );

      const emailsList = nonBlockedLeads.map((l) => l.email);
      const allMatched = await queryInChunks(
        emailsList,
        async (chunk) => {
          const { data } = await supabase
            .from('leads')
            .select('id')
            .eq('workspace_id', workspaceId)
            .in('email', chunk);
          return (data || []) as Array<{ id: string }>;
        },
        { chunkSize: 200, concurrency: 4 }
      );
      leadIds = allMatched.map((r) => r.id);
    }
  } finally {
    await releaseLeadImportLock(importLock);
  }

  const updatedQuota = await getWorkspaceLeadQuotaStatus(workspaceId);

  return reply({
    success: true,
    imported: quotaCheck.attempted_new_leads,
    duplicates: quotaCheck.existing_leads,
    blocked_dnc: blockedCount,
    suppressed_skipped: blockedCount,
    invalid: invalidCount,
    total_submitted: rawLeads.length,
    leadIds,
    quota: updatedQuota,
  });
}
