/**
 * Paid Lead Discovery searches that can be stopped and resumed.
 *
 * Leads found are stored on the job as the search runs (lead_gen_job_progress, migration
 * 069), and credits are charged at each checkpoint for what was revealed since the last
 * one. So a stopped or interrupted search keeps every lead that was paid for, never
 * charges for the same reveal twice, and can carry on later from where it stopped.
 * The progress table is written only by the server (members can read their own rows).
 */
import type { NormalizedLead } from './types';
import { leadRevealCredits, hasRealEmail, hasRealPhone } from './credit-charge';

export const PROGRESS_TABLE = 'lead_gen_job_progress';
/** A running search that hasn't saved progress for this long is treated as interrupted. */
export const STALE_RUNNING_MS = 5 * 60_000;
/** Leads revealed in one go between checkpoints. */
export const ENRICH_BATCH = 5;

export type ProgressState = 'running' | 'stopped' | 'done';

/** Per lead id: what has been charged already (e = email, p = phone). */
export type ChargeLedger = Record<string, { e?: 1; p?: 1 }>;

export interface JobProgress {
  job_id: string;
  workspace_id: string;
  created_by: string | null;
  client_ref: string | null;
  state: ProgressState;
  stop_requested_at: string | null;
  results: NormalizedLead[];
  charged: ChargeLedger;
  charge_seq: number;
  providers_done: string[];
  enrich_done: string[];
  search: {
    filters: Record<string, any>;
    provider_order: string[];
    target_count: number;
    page: number;
    reveal_mode: string;
    /** Large runs: the page size used on every batch, and who earlier batches already found. */
    batch_size?: number;
    exclude?: { emails?: string[]; linkedin?: string[]; nameDomain?: string[] };
  };
  updated_at: string;
  created_at?: string;
}

/** Drops the provider's raw response (it can be large) but keeps the flags the screen reads. */
export function slimLead(lead: NormalizedLead): NormalizedLead {
  const raw = lead.raw_payload || null;
  const keep: Record<string, any> = {};
  if (raw && typeof raw.work_email === 'boolean') keep.work_email = raw.work_email;
  if (raw && typeof raw.mobile_phone === 'boolean') keep.mobile_phone = raw.mobile_phone;
  return { ...lead, raw_payload: Object.keys(keep).length ? keep : null };
}

/** True when the lead still needs the reveal the search asked for. */
export function needsReveal(lead: NormalizedLead, revealMode: string): boolean {
  const wantEmail = revealMode === 'email_only' || revealMode === 'email_and_phone';
  const wantPhone = revealMode === 'phone_only' || revealMode === 'email_and_phone';
  return (wantEmail && !hasRealEmail(lead)) || (wantPhone && !hasRealPhone(lead));
}

/**
 * Flags revealed emails the workspace already has (saved or blocklisted), so they aren't
 * charged. Only emails not charged yet are looked up.
 */
export async function markOwnedContacts(
  leads: NormalizedLead[],
  lookup: ((emails: string[]) => Promise<Set<string>>) | undefined,
  alreadyCharged: (lead: NormalizedLead) => boolean = () => false
): Promise<NormalizedLead[]> {
  if (!lookup) return leads;
  const emailOf = (l: NormalizedLead) => String(l.email || '').trim().toLowerCase();
  const due = leads.filter((l) => hasRealEmail(l) && !l.already_owned && !alreadyCharged(l));
  if (!due.length) return leads;
  const owned = await lookup(Array.from(new Set(due.map(emailOf))));
  const flagged = new Set(due.filter((l) => owned.has(emailOf(l))));
  return flagged.size ? leads.map((l) => (flagged.has(l) ? { ...l, already_owned: true } : l)) : leads;
}

/**
 * What to charge now: each lead against what the ledger says was already charged.
 * Returns the afters/befores for chargeLeadGenCredits and the ledger after this charge.
 */
export function ledgerCharge(
  leads: NormalizedLead[],
  ledger: ChargeLedger
): { afters: NormalizedLead[]; befores: Array<Partial<NormalizedLead>>; credits: number; next: ChargeLedger } {
  const next: ChargeLedger = { ...ledger };
  const afters: NormalizedLead[] = [];
  const befores: Array<Partial<NormalizedLead>> = [];
  let credits = 0;
  // The same address can arrive on two rows (two providers, two spellings of a name): once only.
  const paidEmails = new Set(
    leads.filter((l) => ledger[String(l.id || '')]?.e).map((l) => String(l.email || '').trim().toLowerCase())
  );
  for (const lead of leads) {
    const id = String(lead.id || '');
    if (!id) continue;
    const had = ledger[id] || {};
    const email = String(lead.email || '').trim().toLowerCase();
    const repeat = !had.e && hasRealEmail(lead) && paidEmails.has(email);
    if (hasRealEmail(lead)) paidEmails.add(email);
    const before: Partial<NormalizedLead> = {
      email: had.e || repeat ? 'charged@ledger.invalid' : '',
      phone: had.p ? '+10000000000' : '',
    };
    const c = leadRevealCredits(lead, before);
    if (c <= 0) continue;
    credits += c;
    afters.push(lead);
    befores.push(before);
    next[id] = { ...(had.e || hasRealEmail(lead) ? { e: 1 as const } : {}), ...(had.p || hasRealPhone(lead) ? { p: 1 as const } : {}) };
  }
  return { afters, befores, credits: Math.round(credits * 100) / 100, next };
}

/** Replaces leads by id, keeps order, and appends new ones (a domain lookup can add people). */
export function mergeById(all: NormalizedLead[], updated: NormalizedLead[], replacedIds: string[]): NormalizedLead[] {
  const replaced = new Set(replacedIds);
  const out: NormalizedLead[] = [];
  let inserted = false;
  for (const l of all) {
    if (replaced.has(String(l.id))) {
      if (!inserted) {
        out.push(...updated);
        inserted = true;
      }
      continue;
    }
    out.push(l);
  }
  if (!inserted) out.push(...updated);
  return out;
}

export function isResumable(p: Pick<JobProgress, 'state' | 'updated_at'>, now = Date.now()): boolean {
  if (p.state === 'stopped') return true;
  if (p.state === 'running') return now - Date.parse(p.updated_at) > STALE_RUNNING_MS;
  return false;
}

export function createProgressStore(admin: any, workspaceId: string) {
  return {
    async available(): Promise<boolean> {
      const { error } = await admin.from(PROGRESS_TABLE).select('job_id').limit(1);
      return !error;
    },

    async create(row: Omit<JobProgress, 'updated_at' | 'workspace_id'>): Promise<boolean> {
      const { error } = await admin.from(PROGRESS_TABLE).insert({
        ...row,
        workspace_id: workspaceId,
        results: row.results.map(slimLead),
        updated_at: new Date().toISOString(),
      });
      return !error;
    },

    async load(jobId: string): Promise<JobProgress | null> {
      const { data } = await admin
        .from(PROGRESS_TABLE)
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('job_id', jobId)
        .maybeSingle();
      return (data as JobProgress) || null;
    },

    async save(jobId: string, patch: Partial<JobProgress>): Promise<void> {
      const body: Record<string, any> = { ...patch, updated_at: new Date().toISOString() };
      if (patch.results) body.results = patch.results.map(slimLead);
      await admin.from(PROGRESS_TABLE).update(body).eq('workspace_id', workspaceId).eq('job_id', jobId);
    },

    async stopRequested(jobId: string): Promise<boolean> {
      const { data } = await admin
        .from(PROGRESS_TABLE)
        .select('stop_requested_at')
        .eq('workspace_id', workspaceId)
        .eq('job_id', jobId)
        .maybeSingle();
      return Boolean(data?.stop_requested_at);
    },

    /** Stop the running search with this reference (made by the browser before it starts). */
    async requestStop(clientRef: string, userId: string): Promise<boolean> {
      const { data } = await admin
        .from(PROGRESS_TABLE)
        .update({ stop_requested_at: new Date().toISOString() })
        .eq('workspace_id', workspaceId)
        .eq('created_by', userId)
        .eq('client_ref', clientRef)
        .eq('state', 'running')
        .select('job_id');
      return Array.isArray(data) && data.length > 0;
    },

    /**
     * Takes a stopped or interrupted search to run it again. Only one request can take it:
     * the update matches the state and time it was read with.
     */
    async claimForResume(p: JobProgress, now = Date.now(), clientRef?: string | null): Promise<boolean> {
      if (!isResumable(p, now)) return false;
      const { data } = await admin
        .from(PROGRESS_TABLE)
        .update({
          state: 'running',
          stop_requested_at: null,
          updated_at: new Date(now).toISOString(),
          // So Stop finds the run that is carrying on, not the one that ended.
          ...(clientRef ? { client_ref: clientRef } : {}),
        })
        .eq('workspace_id', workspaceId)
        .eq('job_id', p.job_id)
        .eq('state', p.state)
        .eq('updated_at', p.updated_at)
        .select('job_id');
      return Array.isArray(data) && data.length > 0;
    },

    /** True when this user's same search is already running (a second click, a second tab). */
    async hasRunning(userId: string, search: JobProgress['search'], now = Date.now()): Promise<boolean> {
      const { data } = await admin
        .from(PROGRESS_TABLE)
        .select('search, state, updated_at')
        .eq('workspace_id', workspaceId)
        .eq('created_by', userId)
        .eq('state', 'running')
        .limit(20);
      // Compared as the database returns it: empty fields are dropped and key order isn't kept.
      const key = (s: any) =>
        JSON.stringify([
          s?.reveal_mode,
          s?.target_count,
          s?.page,
          s?.provider_order,
          Object.entries(JSON.parse(JSON.stringify(s?.filters || {}))).sort(([a], [b]) => a.localeCompare(b)),
        ]);
      const wanted = key(search);
      return (Array.isArray(data) ? data : []).some(
        (r: any) => now - Date.parse(r.updated_at) <= STALE_RUNNING_MS && key(r.search) === wanted
      );
    },

    /** Stop offering this user's stopped search again. Its leads stay on screen if open. */
    async dismiss(jobId: string, userId: string, now = Date.now()): Promise<boolean> {
      const p = await this.load(jobId);
      if (!p || p.created_by !== userId || !isResumable(p, now)) return false;
      const { data } = await admin
        .from(PROGRESS_TABLE)
        .update({ state: 'done', updated_at: new Date(now).toISOString() })
        .eq('workspace_id', workspaceId)
        .eq('job_id', jobId)
        .eq('state', p.state)
        .eq('updated_at', p.updated_at)
        .select('job_id');
      return Array.isArray(data) && data.length > 0;
    },

    /** The newest search this user can pick up again, if any. */
    async latestResumable(userId: string, now = Date.now()): Promise<JobProgress | null> {
      const { data } = await admin
        .from(PROGRESS_TABLE)
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('created_by', userId)
        .in('state', ['running', 'stopped'])
        .order('updated_at', { ascending: false })
        .limit(5);
      const rows = (Array.isArray(data) ? data : []) as JobProgress[];
      return rows.find((r) => isResumable(r, now)) || null;
    },
  };
}

export type ProgressStore = ReturnType<typeof createProgressStore>;
