/**
 * Lead storage by plan. Leads in a campaign or a lead list are kept. A lead that is in
 * neither is kept for the plan's retention period, counted from when it was added or last left a
 * campaign (leads.left_campaign_at, migration 068). Leads with a deal, a task, an email
 * conversation or a call are always kept.
 *
 * The workspace owner gets an email at least NOTICE_DAYS before any lead is removed, and
 * only leads that email covered are removed. Notices and removal both stay off until
 * LEAD_CLEANUP_ENABLED=true, because removed leads can't be brought back.
 */
import type { BillingPlanSlug } from './billing/plans';
import { BILLING_PLANS } from './billing/plans';
import { escapeHtmlStrict } from './notification-template';

export const LEAD_RETENTION_DAYS: Record<BillingPlanSlug, number> = {
  free: 7,
  basic_monthly: 14,
  pro_monthly: 14,
  enterprise_monthly: 30,
};
export const DEFAULT_LEAD_RETENTION_DAYS = 7;
/** Leads are removed no sooner than this many days after the notice that named them. */
export const NOTICE_DAYS = 3;
/** At most one notice email per workspace in this many days. */
export const NOTICE_REPEAT_DAYS = 7;
export const NOTICE_KEY_PREFIX = 'lead-cleanup-notice:';
export const SCAN_LOCK_KEY = 'lead-cleanup-scan';
export const SCAN_LOCK_TTL_SECONDS = 3600;
/** Each workspace is looked at about once a day. */
export const WORKSPACE_LOCK_TTL_SECONDS = 20 * 3600;
export const MAX_WORKSPACES_PER_RUN = 25;
export const DELETE_BATCH = 500;
export const MAX_BATCHES_PER_WORKSPACE = 4;

const DAY_MS = 86_400_000;

export function leadRetentionDays(slug: string | null | undefined): number {
  return (slug && LEAD_RETENTION_DAYS[slug as BillingPlanSlug]) || DEFAULT_LEAD_RETENTION_DAYS;
}

export function isLeadCleanupEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return String(env.LEAD_CLEANUP_ENABLED || '').trim().toLowerCase() === 'true';
}

export interface CleanupNotice {
  sentAt: number;
  /** Leads that went stale before this time were named in the notice. */
  coversBefore: number;
}

export function noticeKey(now: number, coversBefore: number): string {
  return `${NOTICE_KEY_PREFIX}${new Date(now).toISOString().slice(0, 10)}:${new Date(coversBefore).toISOString()}`;
}

export function parseNotice(row: { message_key?: string | null; created_at?: string | null } | null | undefined): CleanupNotice | null {
  if (!row?.message_key || !row.created_at) return null;
  const key = String(row.message_key);
  if (!key.startsWith(NOTICE_KEY_PREFIX)) return null;
  const rest = key.slice(NOTICE_KEY_PREFIX.length);
  const cut = rest.indexOf(':');
  if (cut < 0) return null;
  const coversBefore = Date.parse(rest.slice(cut + 1));
  const sentAt = Date.parse(row.created_at);
  if (!Number.isFinite(coversBefore) || !Number.isFinite(sentAt)) return null;
  return { sentAt, coversBefore };
}

/**
 * The cutoff for removal right now: only leads stale before it may go. Null when no notice
 * is at least NOTICE_DAYS old. Never later than what the notice covered, and never later
 * than the plan's current retention allows (a longer plan keeps leads longer).
 */
export function deletionCutoff(notice: CleanupNotice | null, now: number, retentionDays: number): number | null {
  if (!notice) return null;
  if (now - notice.sentAt < NOTICE_DAYS * DAY_MS) return null;
  return Math.min(notice.coversBefore, now - retentionDays * DAY_MS);
}

/** Leads stale before this are due within NOTICE_DAYS: those are the ones a notice names. */
export function noticeCoversBefore(now: number, retentionDays: number): number {
  return now + NOTICE_DAYS * DAY_MS - retentionDays * DAY_MS;
}

export function formatNoticeDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function buildLeadCleanupNoticeEmail(p: {
  due: number;
  removeOn: number;
  retentionDays: number;
  planName: string;
  leadsUrl: string;
}): { subject: string; text: string; html: string } {
  const n = p.due.toLocaleString('en-US');
  const leadWord = p.due === 1 ? 'lead' : 'leads';
  const date = formatNoticeDate(p.removeOn);
  const subject = `${n} ${leadWord} not in a campaign or list will be removed on ${date}`;
  const lines = [
    `${n} ${leadWord} in your ScalePods workspace ${p.due === 1 ? 'is' : 'are'} not in any campaign or list and will be removed on ${date}.`,
    `Your ${p.planName} plan keeps leads that aren't in a campaign or list for ${p.retentionDays} days after they were added or left a campaign.`,
    `To keep them, add them to a campaign or a list before ${date}. Leads with a deal, a task, an email conversation or a call are always kept.`,
    `Open your leads: ${p.leadsUrl}`,
  ];
  const text = lines.join('\n\n');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">
<p>${escapeHtmlStrict(lines[0])}</p>
<p>${escapeHtmlStrict(lines[1])}</p>
<p>${escapeHtmlStrict(lines[2])}</p>
<p><a href="${escapeHtmlStrict(p.leadsUrl)}">Open your leads</a></p>
</div>`;
  return { subject, text, html };
}

export interface WorkspaceCleanupResult {
  workspaceId: string;
  planSlug: string;
  retentionDays: number;
  noticeSent?: { due: number; removeOn: number };
  noticeError?: string;
  removed: number;
  skipped?: 'disabled' | 'no_owner_email';
}

export interface LeadCleanupDeps {
  now?: number;
  enabled?: boolean;
  getPlanSlug?: (workspaceId: string) => Promise<string>;
  getOwnerEmail?: (workspaceId: string) => Promise<string | null>;
  sendMail?: (m: { to: string; subject: string; text: string; html: string }) => Promise<boolean>;
  leadsUrl?: string;
}

async function latestNotice(admin: any, workspaceId: string): Promise<CleanupNotice | null> {
  const { data, error } = await admin
    .from('reply_notification_logs')
    .select('message_key, created_at')
    .eq('workspace_id', workspaceId)
    .eq('status', 'sent')
    .ilike('message_key', `${NOTICE_KEY_PREFIX}%`)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return parseNotice(data[0]);
}

async function summary(admin: any, workspaceId: string, staleBefore: number): Promise<{ due: number; oldest: number | null }> {
  const { data, error } = await admin.rpc('lead_cleanup_summary', {
    p_workspace_id: workspaceId,
    p_stale_before: new Date(staleBefore).toISOString(),
  });
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  const oldest = row?.oldest ? Date.parse(row.oldest) : NaN;
  return { due: Number(row?.due || 0), oldest: Number.isFinite(oldest) ? oldest : null };
}

/**
 * Removes the leads a notice already covered, then sends a new notice if more leads are
 * due within NOTICE_DAYS and none went out in the last NOTICE_REPEAT_DAYS.
 */
export async function runLeadCleanupForWorkspace(
  admin: any,
  workspaceId: string,
  deps: LeadCleanupDeps
): Promise<WorkspaceCleanupResult> {
  const now = deps.now ?? Date.now();
  const planSlug = deps.getPlanSlug ? await deps.getPlanSlug(workspaceId) : 'free';
  const retentionDays = leadRetentionDays(planSlug);
  const result: WorkspaceCleanupResult = { workspaceId, planSlug, retentionDays, removed: 0 };
  if (!(deps.enabled ?? isLeadCleanupEnabled())) {
    result.skipped = 'disabled';
    return result;
  }

  let notice = await latestNotice(admin, workspaceId);

  const cutoff = deletionCutoff(notice, now, retentionDays);
  if (cutoff !== null) {
    for (let i = 0; i < MAX_BATCHES_PER_WORKSPACE; i++) {
      const { data, error } = await admin.rpc('lead_cleanup_delete', {
        p_workspace_id: workspaceId,
        p_stale_before: new Date(cutoff).toISOString(),
        p_limit: DELETE_BATCH,
      });
      if (error) throw new Error(error.message);
      const n = Number(data || 0);
      result.removed += n;
      if (n < DELETE_BATCH) break;
    }
  }

  if (notice && now - notice.sentAt < NOTICE_REPEAT_DAYS * DAY_MS) return result;

  const coversBefore = noticeCoversBefore(now, retentionDays);
  const { due, oldest } = await summary(admin, workspaceId, coversBefore);
  if (due <= 0) return result;

  const to = deps.getOwnerEmail ? await deps.getOwnerEmail(workspaceId) : null;
  if (!to) {
    result.skipped = 'no_owner_email';
    return result;
  }
  // The first removal comes NOTICE_DAYS from now, or later if the oldest lead is still inside its period.
  const removeOn = Math.max(now + NOTICE_DAYS * DAY_MS, (oldest ?? now) + retentionDays * DAY_MS);
  const planName = BILLING_PLANS[planSlug as BillingPlanSlug]?.name || 'current';
  const mail = buildLeadCleanupNoticeEmail({
    due,
    removeOn,
    retentionDays,
    planName,
    leadsUrl: deps.leadsUrl || 'https://sales.scalepods.tech/dashboard/email',
  });

  let ok = false;
  let err: string | null = null;
  try {
    ok = deps.sendMail ? await deps.sendMail({ to, ...mail }) : false;
    if (!ok) err = 'Mail provider did not accept the message';
  } catch (e: any) {
    err = String(e?.message || e).slice(0, 300);
  }
  await admin.from('reply_notification_logs').insert({
    workspace_id: workspaceId,
    message_key: noticeKey(now, coversBefore),
    notify_email: to,
    category: 'all',
    detected_intent: 'lead_cleanup_notice',
    status: ok ? 'sent' : 'failed',
    error_message: err,
    created_at: new Date(now).toISOString(),
  });
  if (ok) result.noticeSent = { due, removeOn };
  else result.noticeError = err || 'failed';
  return result;
}

/** What the leads page shows: leads named in the latest notice that are still due. */
export async function getLeadCleanupBanner(
  admin: any,
  workspaceId: string,
  deps: { now?: number; enabled?: boolean; getPlanSlug?: (workspaceId: string) => Promise<string> } = {}
): Promise<{ due: number; removeOn: string; retentionDays: number } | null> {
  if (!(deps.enabled ?? isLeadCleanupEnabled())) return null;
  const now = deps.now ?? Date.now();
  const notice = await latestNotice(admin, workspaceId);
  if (!notice) return null;
  const planSlug = deps.getPlanSlug ? await deps.getPlanSlug(workspaceId) : 'free';
  const retentionDays = leadRetentionDays(planSlug);
  const staleBefore = Math.min(notice.coversBefore, now + NOTICE_DAYS * DAY_MS - retentionDays * DAY_MS);
  const { due, oldest } = await summary(admin, workspaceId, staleBefore);
  if (due <= 0) return null;
  const removeOn = Math.max(notice.sentAt + NOTICE_DAYS * DAY_MS, (oldest ?? now) + retentionDays * DAY_MS, now);
  return { due, removeOn: new Date(removeOn).toISOString(), retentionDays };
}

async function lock(admin: any, key: string, ttl: number): Promise<boolean> {
  const { data, error } = await admin.rpc('try_acquire_worker_lock', { p_lock_key: key, p_ttl_seconds: ttl });
  if (error) return false;
  return Boolean(data);
}

export interface LeadCleanupRunResult {
  scanned: boolean;
  enabled: boolean;
  workspaces: WorkspaceCleanupResult[];
  errors: Array<{ workspaceId: string; error: string }>;
}

/** Driven by the background tick: at most once an hour, each workspace about once a day. */
export async function runLeadCleanup(
  admin: any,
  deps: LeadCleanupDeps & { deadlineMs?: number; maxWorkspaces?: number } = {}
): Promise<LeadCleanupRunResult> {
  const enabled = deps.enabled ?? isLeadCleanupEnabled();
  const result: LeadCleanupRunResult = { scanned: false, enabled, workspaces: [], errors: [] };
  if (!enabled) return result;
  const deadline = deps.deadlineMs ?? Date.now() + 120_000;
  const max = deps.maxWorkspaces ?? MAX_WORKSPACES_PER_RUN;

  if (!(await lock(admin, SCAN_LOCK_KEY, SCAN_LOCK_TTL_SECONDS))) return result;
  result.scanned = true;

  const { data: workspaces, error } = await admin
    .from('workspaces')
    .select('id')
    .order('created_at', { ascending: true })
    .limit(2000);
  if (error || !Array.isArray(workspaces)) return result;

  let processed = 0;
  for (const ws of workspaces) {
    if (processed >= max || Date.now() > deadline) break;
    const id = String(ws.id);
    if (!(await lock(admin, `lead-cleanup:${id}`, WORKSPACE_LOCK_TTL_SECONDS))) continue;
    processed++;
    try {
      result.workspaces.push(await runLeadCleanupForWorkspace(admin, id, { ...deps, enabled }));
    } catch (e: any) {
      result.errors.push({ workspaceId: id, error: String(e?.message || e).slice(0, 300) });
    }
  }
  return result;
}
