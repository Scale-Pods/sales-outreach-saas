/**
 * Imports a batch of leads into one workspace: checks emails, skips blocked
 * addresses, enforces the plan's lead limit and merges with stored leads.
 * Used by the dashboard import (session) and the public API (API key).
 */
import { enforceLeadQuotaBeforeInsert, getWorkspaceLeadQuotaStatus } from '@/lib/email/quotas';
import { acquireLeadImportLock, releaseLeadImportLock, leadImportMayProceed, LEAD_IMPORT_BUSY_MESSAGE } from '@/lib/email/lead-import-lock';
import { findActiveSuppressions } from '@/lib/email/suppression';
import { MAX_CUSTOM_VARIABLES } from '@/lib/email/lead-importer';
import { MAX_CUSTOM_CHARS, MAX_FIELD_CHARS, MAX_URL_CHARS } from '@/lib/leads/limits';
import { mergeImportedLead, mergeWithStoredLeads, upsertLeadRows } from '@/lib/email/lead-merge';
import { withLeadLocationFields } from '@/lib/email/lead-timezone';
import { queryInChunks, writeInChunks } from '@/lib/email/chunked-supabase';
import { detectPhoneSlot } from '@/lib/email/lead-importer';
import { readPhone, toCountry } from '@/lib/leads/phone';
import { isUnlimitedQuota } from '@/lib/email/billing/format';
import { shownPhone } from '@/lib/leads/shown-phone';

export type LeadImportOutcome = { status: number; body: Record<string, any> };

/** A text field from an import row; numbers are kept as text, anything else is dropped. */
function textField(value: unknown, max = MAX_FIELD_CHARS): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  return value.trim().slice(0, max).trim() || null;
}

/** Where a number without a country code is taken to be from when the lead's row doesn't say. */
const DEFAULT_COUNTRY = 'IN';

/**
 * A lead's number, read with its own country when the row names one. `phone` is the number written
 * out in full, except where the country was only assumed: then it stays as it was typed, so a guess
 * isn't used to work out the lead's time zone.
 */
function phoneFields(item: any): { phone: string | null; phone_e164: string | null } {
  const raw = shownPhone(textField(item?.phone)) ?? shownPhone(textField(item?.whatsapp));
  if (!raw) return { phone: null, phone_e164: null };
  const country = toCountry(item?.country);
  const own = readPhone(raw, country ?? DEFAULT_COUNTRY);
  const read = own.ok || !country ? own : readPhone(raw, DEFAULT_COUNTRY);
  if (!read.ok) return { phone: raw, phone_e164: null };
  if (!read.assumedCountry || (country && own.ok)) return { phone: read.e164, phone_e164: read.e164 };
  return { phone: databaseReads(raw) === read.e164 ? raw : read.e164.slice(3), phone_e164: read.e164 };
}

/**
 * What the database itself makes of a typed number when a lead is saved (leads_normalize_phone_e164
 * in migration 078): anything with 11 to 15 digits counts, 10 digits are taken as Indian.
 */
function databaseReads(raw: string): string | null {
  const d = raw.trim().replace(/^00/, '+').replace(/[^0-9+]/g, '');
  if (/^\+\d{8,15}$/.test(d)) return d;
  if (/^0?\d{10}$/.test(d)) return `+91${d.slice(-10)}`;
  return /^\d{11,15}$/.test(d) ? `+${d}` : null;
}

/** Backup numbers ("Phone 2") are tried when the first isn't on WhatsApp, so they are saved readable too. */
function cleanCustomVariables(item: any): Record<string, any> {
  const vars = item?.custom_variables;
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return {};
  const out: Record<string, any> = { ...vars };
  for (const [k, v] of Object.entries(out)) {
    if ((detectPhoneSlot(k) ?? 0) < 2) continue;
    const read = readPhone(v, toCountry(item?.country) ?? DEFAULT_COUNTRY);
    if (read.ok) out[k] = read.e164;
  }
  return out;
}

/**
 * The phone of a lead that also has an email. A number that can't be read is kept as typed only when
 * the database wouldn't turn it into someone else's number (it takes any 11 to 15 digits as one).
 */
function emailLeadPhone(item: any): { phone: string | null; phone_e164?: string } {
  const { phone, phone_e164 } = phoneFields(item);
  if (phone_e164) return { phone, phone_e164 };
  if (!phone) return { phone: null };
  return { phone: databaseReads(phone) ? null : phone };
}

/** One request's worth. The apps send 500 at a time; this only stops a request made to overload the import. */
const MAX_LEADS_PER_REQUEST = 10_000;

const reply = (body: Record<string, any>, status = 200): LeadImportOutcome => ({ status, body });

export async function importLeadsIntoWorkspace(
  supabase: any,
  workspaceId: string,
  rawLeads: any[]
): Promise<LeadImportOutcome> {
  const MAX_CUSTOM_VARS_BYTES = 8192;
  if (rawLeads.length > MAX_LEADS_PER_REQUEST) {
    return reply(
      { success: false, error: `Send up to ${MAX_LEADS_PER_REQUEST.toLocaleString('en-US')} leads at a time (received ${rawLeads.length.toLocaleString('en-US')}).` },
      413
    );
  }
  const submittedCustomKeys = new Set<string>();
  for (const item of rawLeads) {
    // the older place for extra columns has the same limit
    if (item?.custom_fields && typeof item.custom_fields === 'object' && Buffer.byteLength(JSON.stringify(item.custom_fields), 'utf8') > MAX_CUSTOM_VARS_BYTES) {
      return reply({ success: false, error: 'Lead custom_fields exceeds 8 KB maximum serialized size limit.' }, 400);
    }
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
        // a second and third number have their own places, next to the ten custom fields
        if (k && k !== 'phone_2' && k !== 'phone_3') submittedCustomKeys.add(k);
        if (typeof val === 'string' && val.length > MAX_CUSTOM_CHARS) {
          item.custom_variables[k] = `${val.slice(0, MAX_CUSTOM_CHARS - 3)}...`;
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
      const read = !email ? phoneFields(item) : null;
      const phoneE164 = read?.phone_e164 ?? null;
      if (phoneE164 && !phoneOnlyMap.has(phoneE164)) {
        phoneOnlyMap.set(phoneE164, withLeadLocationFields({
          workspace_id: workspaceId,
          email: null,
          phone: read!.phone,
          phone_e164: phoneE164,
          first_name: textField(item.first_name),
          last_name: textField(item.last_name),
          company: textField(item.company),
          job_title: textField(item.job_title),
          website: textField(item.website, MAX_URL_CHARS),
          custom_fields:
            typeof item.custom_fields === 'object' && item.custom_fields ? item.custom_fields : {},
          custom_variables: cleanCustomVariables(item),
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
        ...emailLeadPhone(item),
        job_title: textField(item.job_title),
        website: textField(item.website, MAX_URL_CHARS),
        custom_fields:
          typeof item.custom_fields === 'object' && item.custom_fields ? item.custom_fields : {},
        custom_variables: cleanCustomVariables(item),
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

  // A number the workspace already has, on a WhatsApp-only lead or on one with an email, is the same
  // person: their lead gets the file's new values instead of a second lead (and a second message).
  type Stored = Record<string, any> & { id: string; phone_e164: string };
  const existing = await queryInChunks(
    allowed.map((r) => r.phone_e164 as string),
    async (chunk) => {
      const { data, error } = await supabase.from('leads').select('*').eq('workspace_id', workspaceId).in('phone_e164', chunk);
      if (error) throw new Error(error.message);
      return (data || []) as Stored[];
    },
    { chunkSize: 100, concurrency: 4 }
  ).catch((e: Error) => e);
  if (existing instanceof Error) {
    return reply(
      { success: false, error: 'Leads with only a phone number aren\'t switched on for your account yet. Please contact support.', code: 'WHATSAPP_LEADS_NOT_READY' },
      400
    );
  }
  const stored = new Map<string, Stored>();
  for (const r of existing) {
    const before = stored.get(r.phone_e164);
    if (!before || (before.email && !r.email)) stored.set(r.phone_e164, r);
  }
  const fresh = allowed.filter((r) => !stored.has(r.phone_e164));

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

  await updateStoredLeads(supabase, allowed.filter((r) => stored.has(r.phone_e164)).map((r) => ({ before: stored.get(r.phone_e164)!, row: r })));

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
    leadIds: insertedIds.concat([...stored.values()].map((r) => r.id)),
    quota: await getWorkspaceLeadQuotaStatus(workspaceId),
  });
}

const UPDATABLE = ['first_name', 'last_name', 'company', 'job_title', 'website', 'country', 'state', 'city', 'timezone', 'timezone_source', 'custom_fields', 'custom_variables'] as const;

/** Writes the file's filled cells onto leads the workspace already has; rows that change nothing are left alone. */
async function updateStoredLeads(supabase: any, pairs: Array<{ before: Record<string, any>; row: Record<string, any> }>): Promise<void> {
  const patches = pairs.flatMap(({ before, row }) => {
    const merged = mergeImportedLead(before, row);
    const patch: Record<string, any> = {};
    // Matched by number alone, a lead with an email may be a colleague on the same office line. Their
    // own name, company and time zone stay; the file only fills what is empty and adds its columns.
    const known = Boolean(before.email);
    const filled = (f: string) => {
      const at = f === 'timezone_source' ? before.timezone : before[f];
      return at !== null && at !== undefined && String(at).trim() !== '';
    };
    for (const f of UPDATABLE) {
      if (known && f !== 'custom_fields' && f !== 'custom_variables' && filled(f)) continue;
      // a column this database doesn't have yet isn't in what we read back
      if (f in before && merged[f] !== undefined && JSON.stringify(merged[f] ?? null) !== JSON.stringify(before[f] ?? null)) patch[f] = merged[f];
    }
    return Object.keys(patch).length ? [{ id: before.id as string, patch }] : [];
  });
  await writeInChunks(
    patches,
    async ([p]) => {
      const { error } = await supabase.from('leads').update(p.patch).eq('id', p.id);
      if (error) throw new Error(error.message);
    },
    { chunkSize: 1, concurrency: 8 }
  );
}
