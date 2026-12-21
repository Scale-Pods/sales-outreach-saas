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
import { toE164 } from '@/lib/whatsapp/meta';
import { isUnlimitedQuota } from '@/lib/email/billing/format';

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
  const phoneOnlyMap = new Map<string, any>();
  let invalidCount = 0;

  for (const item of rawLeads) {
    const email = typeof item?.email === 'string' ? item.email.toLowerCase().trim() : '';
    if (!email || !emailRegex.test(email)) {
      // WhatsApp-only lead: no email, but a usable phone number
      const phoneE164 = !email ? toE164(textField(item?.phone) || textField(item?.whatsapp)) : null;
      if (phoneE164 && !phoneOnlyMap.has(phoneE164)) {
        phoneOnlyMap.set(phoneE164, withLeadLocationFields({
          workspace_id: workspaceId,
          email: null,
          phone: textField(item.phone) || textField(item.whatsapp),
          phone_e164: phoneE164,
          first_name: textField(item.first_name),
          last_name: textField(item.last_name),
          company: textField(item.company),
          job_title: textField(item.job_title),
          website: textField(item.website),
          custom_fields:
            typeof item.custom_fields === 'object' && item.custom_fields ? item.custom_fields : {},
          custom_variables:
            typeof item.custom_variables === 'object' && item.custom_variables
              ? item.custom_variables
              : {},
        }, item));
      } else if (!phoneE164) {
        invalidCount++;
      }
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
  if (normalizedLeads.length === 0 && phoneOnlyMap.size === 0) {
    return reply(
      { success: false, error: 'No valid email addresses or phone numbers found', invalid: invalidCount },
      400
    );
  }
  if (normalizedLeads.length === 0) {
    return importPhoneOnlyLeads(supabase, workspaceId, Array.from(phoneOnlyMap.values()), invalidCount, rawLeads.length);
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

  // WhatsApp-only rows that came in the same file
  let phoneOnly: { imported: number; duplicates: number; blocked: number; leadIds: string[] } | null = null;
  if (phoneOnlyMap.size > 0) {
    const out = await importPhoneOnlyLeads(supabase, workspaceId, Array.from(phoneOnlyMap.values()), 0, 0);
    if (out.status === 200) {
      phoneOnly = { imported: out.body.imported, duplicates: out.body.duplicates, blocked: out.body.blocked_dnc, leadIds: out.body.leadIds };
      leadIds = leadIds.concat(out.body.leadIds);
    } else {
      invalidCount += phoneOnlyMap.size;
    }
  }

  const updatedQuota = await getWorkspaceLeadQuotaStatus(workspaceId);

  return reply({
    success: true,
    imported: quotaCheck.attempted_new_leads + (phoneOnly?.imported ?? 0),
    duplicates: quotaCheck.existing_leads + (phoneOnly?.duplicates ?? 0),
    blocked_dnc: blockedCount + (phoneOnly?.blocked ?? 0),
    suppressed_skipped: blockedCount + (phoneOnly?.blocked ?? 0),
    whatsapp_only: phoneOnly?.imported ?? 0,
    invalid: invalidCount,
    total_submitted: rawLeads.length,
    leadIds,
    quota: updatedQuota,
  });
}

/**
 * WhatsApp-only leads (a phone number, no email): skips numbers that opted out, counts against the
 * plan's lead limit, and adds only numbers the workspace doesn't already have as phone-only leads.
 * Needs migration 078 (leads.phone_e164, email optional).
 */
async function importPhoneOnlyLeads(
  supabase: any,
  workspaceId: string,
  rows: any[],
  invalidCount: number,
  totalSubmitted: number
): Promise<LeadImportOutcome> {
  const phones = rows.map((r) => r.phone_e164 as string);
  const blocked = new Set(
    (
      await queryInChunks(
        phones,
        async (chunk) => {
          const { data } = await supabase
            .from('global_blocklist')
            .select('value, resubscribed_at')
            .eq('workspace_id', workspaceId)
            .eq('type', 'phone')
            .in('value', chunk);
          return (data || []) as Array<{ value: string; resubscribed_at: string | null }>;
        },
        { chunkSize: 200, concurrency: 4 }
      )
    )
      .filter((b) => !b.resubscribed_at)
      .map((b) => b.value)
  );
  const allowed = rows.filter((r) => !blocked.has(r.phone_e164));

  const existing = await queryInChunks(
    allowed.map((r) => r.phone_e164 as string),
    async (chunk) => {
      const { data, error } = await supabase
        .from('leads')
        .select('id, phone_e164')
        .eq('workspace_id', workspaceId)
        .is('email', null)
        .in('phone_e164', chunk);
      if (error) throw new Error(error.message);
      return (data || []) as Array<{ id: string; phone_e164: string }>;
    },
    { chunkSize: 200, concurrency: 4 }
  ).catch((e: Error) => e);
  if (existing instanceof Error) {
    return reply(
      { success: false, error: 'WhatsApp-only leads need database migration 078 first.', code: 'WHATSAPP_LEADS_NOT_READY' },
      400
    );
  }
  const have = new Set(existing.map((r) => r.phone_e164));
  const fresh = allowed.filter((r) => !have.has(r.phone_e164));

  const quota = await getWorkspaceLeadQuotaStatus(workspaceId);
  if (!isUnlimitedQuota(quota.max_leads) && fresh.length > quota.remaining_leads) {
    return reply(
      {
        success: false,
        error: `This import contains ${fresh.length.toLocaleString()} new leads, but your workspace has ${quota.remaining_leads.toLocaleString()} lead slots remaining.`,
        code: 'LEAD_QUOTA_EXCEEDED',
        current_leads: quota.current_leads,
        max_leads: quota.max_leads,
        remaining_leads: quota.remaining_leads,
        attempted_new_leads: fresh.length,
      },
      400
    );
  }

  const insertedIds: string[] = [];
  await writeInChunks(
    fresh,
    async (chunk) => {
      const { data, error } = await supabase.from('leads').insert(chunk).select('id');
      if (error) throw new Error(error.message);
      for (const r of data || []) insertedIds.push(r.id);
    },
    { chunkSize: 500, concurrency: 1 }
  );

  return reply({
    success: true,
    imported: fresh.length,
    duplicates: allowed.length - fresh.length,
    blocked_dnc: rows.length - allowed.length,
    suppressed_skipped: rows.length - allowed.length,
    invalid: invalidCount,
    whatsapp_only: fresh.length,
    total_submitted: totalSubmitted,
    leadIds: insertedIds.concat(existing.map((r) => r.id)),
    quota: await getWorkspaceLeadQuotaStatus(workspaceId),
  });
}
