/**
 * Lead Discovery keeps what it found (lead_gen_job_progress, migration 069), so results can be
 * downloaded again, and a contact the workspace already paid for is filled in from there
 * instead of being bought, and charged, a second time.
 */
import { hasRealEmail, hasRealPhone } from './credit-charge';
import { PROGRESS_TABLE, slimLead } from './job-progress';
import type { LeadGenStore } from './waterfall';
import type { NormalizedLead } from './types';

/** How many stored searches are read when looking for contacts already paid for. */
const LOOKBACK_ROWS = 200;

export interface StoredContact {
  email?: string;
  email_status?: string | null;
  phone?: string;
  enriched_by?: string | null;
}

/** The same person across searches: their LinkedIn profile, or the provider's own id. */
export function contactKeys(lead: Partial<NormalizedLead>): string[] {
  const keys: string[] = [];
  const slug = String(lead.linkedin_url || '').match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1];
  if (slug) keys.push(`li:${slug.toLowerCase()}`);
  if (lead.source_provider && lead.provider_person_id) {
    keys.push(`id:${String(lead.source_provider).toLowerCase()}:${lead.provider_person_id}`);
  }
  return keys;
}

export function indexStoredContacts(rows: Array<{ results?: unknown }>): Map<string, StoredContact> {
  const map = new Map<string, StoredContact>();
  for (const row of rows) {
    for (const lead of Array.isArray(row.results) ? (row.results as NormalizedLead[]) : []) {
      const email = hasRealEmail(lead) ? String(lead.email).trim().toLowerCase() : '';
      const phone = hasRealPhone(lead) ? String(lead.phone) : '';
      if (!email && !phone) continue;
      for (const key of contactKeys(lead)) {
        const had = map.get(key) || {};
        map.set(key, {
          email: had.email || email || undefined,
          email_status: had.email_status || (email ? lead.email_status : null),
          phone: had.phone || phone || undefined,
          enriched_by: had.enriched_by || lead.enriched_by || lead.source_provider,
        });
      }
    }
  }
  return map;
}

/** Never throws: without the table or on a failed read, contacts are looked up as before. */
export async function loadStoredContacts(admin: any, workspaceId: string): Promise<Map<string, StoredContact>> {
  try {
    const { data, error } = await admin
      .from(PROGRESS_TABLE)
      .select('results')
      .eq('workspace_id', workspaceId)
      .order('updated_at', { ascending: false })
      .limit(LOOKBACK_ROWS);
    if (error || !Array.isArray(data)) return new Map();
    return indexStoredContacts(data);
  } catch {
    return new Map();
  }
}

/** Fills in the wanted contacts the workspace already has. Returns the same object when there is none. */
export function withStoredContact(
  lead: NormalizedLead,
  stored: Map<string, StoredContact>,
  revealMode: string
): NormalizedLead {
  if (lead.record_kind === 'company' || !stored.size) return lead;
  const hit = contactKeys(lead).map((k) => stored.get(k)).find(Boolean);
  if (!hit) return lead;
  const email = revealMode !== 'phone_only' && !hasRealEmail(lead) ? hit.email : undefined;
  const phone = revealMode !== 'email_only' && !hasRealPhone(lead) ? hit.phone : undefined;
  if (!email && !phone) return lead;
  return {
    ...lead,
    ...(email ? { email, email_status: hit.email_status || lead.email_status } : {}),
    ...(phone ? { phone } : {}),
    enriched: true,
    enriched_by: hit.enriched_by || lead.enriched_by || lead.source_provider,
    preview_only: false,
    is_obfuscated_contact: false,
    access_tier: 'enriched',
  };
}

/** Keeps a finished search or reveal so it can be downloaded again. Never throws. */
export async function saveSearchResults(params: {
  store: LeadGenStore;
  admin: any;
  workspaceId: string;
  userId: string;
  leads: NormalizedLead[];
  search: {
    filters: Record<string, any>;
    provider_order: string[];
    reveal_mode: string;
    target_count: number;
    page?: number;
  };
  /** The search's job, when one already exists. */
  jobId?: string | null;
}): Promise<boolean> {
  const { admin, store, leads, search } = params;
  if (!leads.length) return false;
  try {
    let jobId = params.jobId || null;
    if (!jobId) {
      jobId = await store.createJob({
        createdBy: params.userId,
        icpFilters: search.filters as any,
        providerOrder: search.provider_order,
        targetCount: Math.min(200, Math.max(1, search.target_count)),
      });
      await store.completeJob(jobId, { status: 'completed', leadsFound: leads.length, duplicatesSkipped: 0 });
    }
    const { error } = await admin.from(PROGRESS_TABLE).insert({
      job_id: jobId,
      workspace_id: params.workspaceId,
      created_by: params.userId,
      state: 'done',
      results: leads.map(slimLead),
      search: { page: 1, ...search },
      updated_at: new Date().toISOString(),
    });
    return !error;
  } catch {
    return false;
  }
}

/** A phone that arrived after its reveal was saved: added to the stored results. Never throws. */
export async function addStoredPhone(admin: any, workspaceId: string, requestId: string, phone: string): Promise<void> {
  try {
    const { data } = await admin
      .from(PROGRESS_TABLE)
      .select('job_id, results')
      .eq('workspace_id', workspaceId)
      .contains('results', JSON.stringify([{ phone_poll_request_id: requestId }]))
      .limit(10);
    for (const row of Array.isArray(data) ? data : []) {
      const results = (row.results || []).map((l: NormalizedLead) =>
        l.phone_poll_request_id === requestId ? { ...l, phone } : l
      );
      await admin.from(PROGRESS_TABLE).update({ results }).eq('workspace_id', workspaceId).eq('job_id', row.job_id);
    }
  } catch {
    // The phone is on screen; only the stored copy missed it.
  }
}
