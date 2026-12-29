/**
 * Lead storage by plan.
 *
 * Nothing is removed while a workspace is paying: renewals, plan changes and subscribing again
 * all keep everything. Only a workspace that is not paying has leads removed:
 * - never paid (Free): a lead is kept for 14 days,
 * - paid plan ended: kept for the last plan's period, counted from the day it ended
 *   (Basic 14, Growth 21, Enterprise 30 days).
 *
 * Leads in a campaign or a lead list, or with a deal, a task, an email conversation or a call,
 * are always kept. For the rest the period counts from when the lead was added or last left a
 * campaign (leads.left_campaign_at, migration 068). Saved Lead Discovery results follow the
 * same periods.
 *
 * The workspace owner gets an email at least NOTICE_DAYS before any lead is removed, and
 * only leads that email covered are removed. Notices and removal both stay off until
 * LEAD_CLEANUP_ENABLED=true, because removed leads can't be brought back.
 */
import type { BillingPlanSlug } from './billing/plans';
import { BILLING_PLANS } from './billing/plans';
import { escapeHtmlStrict } from './notification-template';

export const LEAD_RETENTION_DAYS: Record<BillingPlanSlug, number> = {
  free: 14,
  basic_monthly: 14,
  pro_monthly: 21,
  enterprise_monthly: 30,
};
export const DEFAULT_LEAD_RETENTION_DAYS = 14;
/** Saved Lead Discovery results (migration 069). */
export const SEARCH_RESULTS_TABLE = 'lead_gen_job_progress';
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

/** Where a workspace stands for storage. */
export interface LeadStorage {
  /** A paid plan is running (or paused): nothing is removed. */
  paying: boolean;
  /** The plan whose period applies: the last paid one, or 'free' when it never paid. */
  planSlug: BillingPlanSlug;
  /** When the paid plan ended. Null when it never paid, or is paying. */
  endedAt: number | null;
}

/**
 * Works out storage from the billing rows. When a workspace has paid before but there is no
 * end date to count from, it is treated as paying: keeping data is the safe side.
 */
export function leadStorage(
  input: {
    subscription?: {
      plan_slug?: string | null;
      subscription_status?: string | null;
      current_period_end?: string | null;
    } | null;
    /** The newest paid invoice. */
    lastInvoice?: { plan_slug?: string | null; issued_at?: string | null } | null;
    /** The admin-granted plan that ends last, if any. */
    override?: { plan_tier?: string | null; expires_at?: string | null } | null;
  },
  now: number
): LeadStorage {
  const paidSlug = (v: unknown): BillingPlanSlug | null =>
    typeof v === 'string' && v !== 'free' && v in BILLING_PLANS ? (v as BillingPlanSlug) : null;
  const time = (v: unknown) => {
    const t = typeof v === 'string' ? Date.parse(v) : NaN;
    return Number.isFinite(t) ? t : null;
  };
  const sub = input.subscription || null;
  const status = sub?.subscription_status || 'free';
  const periodEnd = time(sub?.current_period_end);
  const subSlug = paidSlug(sub?.plan_slug);
  const invoiceSlug = paidSlug(input.lastInvoice?.plan_slug);
  const overrideSlug = paidSlug(input.override?.plan_tier);
  const overrideEnd = time(input.override?.expires_at);

  const running =
    ['active', 'authenticated', 'pending', 'paused'].includes(status) && Boolean(subSlug || invoiceSlug);
  const paidThrough = status === 'cancelled' && periodEnd !== null && periodEnd > now;
  if (running || paidThrough || (overrideSlug && overrideEnd !== null && overrideEnd > now)) {
    return { paying: true, planSlug: subSlug || invoiceSlug || overrideSlug || 'free', endedAt: null };
  }

  const ends: Array<{ slug: BillingPlanSlug; endedAt: number | null }> = [];
  if (overrideSlug && overrideEnd !== null) ends.push({ slug: overrideSlug, endedAt: overrideEnd });
  const billed = invoiceSlug || (['cancelled', 'halted', 'completed'].includes(status) ? subSlug : null);
  if (billed) {
    // A paid invoice covers about a month, when the subscription no longer has the date.
    const issued = time(input.lastInvoice?.issued_at);
    ends.push({ slug: billed, endedAt: periodEnd ?? (issued === null ? null : issued + 31 * DAY_MS) });
  }
  if (!ends.length) return { paying: false, planSlug: 'free', endedAt: null };
  if (ends.some((e) => e.endedAt === null || e.endedAt > now)) {
    return { paying: true, planSlug: ends[0].slug, endedAt: null };
  }
  const last = ends.sort((a, b) => Number(b.endedAt) - Number(a.endedAt))[0];
  return { paying: false, planSlug: last.slug, endedAt: last.endedAt };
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
  /** True when a paid plan ended; false for a workspace that is on Free and never paid. */
  planEnded?: boolean;
}): { subject: string; text: string; html: string } {
  const n = p.due.toLocaleString('en-US');
  const leadWord = p.due === 1 ? 'lead' : 'leads';
  const verb = p.due === 1 ? 'is' : 'are';
  const date = formatNoticeDate(p.removeOn);
  const subject = `${n} ${leadWord} not in a campaign or list will be removed on ${date}`;
  const summaryLine = `${n} ${leadWord} in your ScalePods workspace ${verb} not in any campaign or list and will be removed on ${date}.`;
  const ruleLine = p.planEnded
    ? `Your ${p.planName} plan has ended. Leads that aren't in a campaign or list are kept for ${p.retentionDays} days after it ends. Subscribe again to keep everything.`
    : `The ${p.planName} plan keeps leads that aren't in a campaign or list for ${p.retentionDays} days after they were added or left a campaign. Nothing is removed while you have a paid plan.`;
  const keepLine = `To keep them, add them to a campaign or a list before ${date}. Leads with a deal, a task, an email conversation or a call are always kept.`;

  const text = [
    summaryLine,
    '',
    `SUMMARY`,
    `- Leads scheduled for removal: ${n}`,
    `- Scheduled removal date: ${date} (UTC)`,
    `- ${p.planEnded ? 'Plan that ended' : 'Current plan'}: ${p.planName}`,
    `- Idle-lead retention window: ${p.retentionDays} days`,
    '',
    ruleLine,
    keepLine,
    '',
    `ALWAYS KEPT (never auto-removed):`,
    `- Leads in any active or paused campaign`,
    `- Leads saved in any list`,
    `- Leads linked to a deal, task, email conversation, or call`,
    '',
    `Review & keep your leads: ${p.leadsUrl}`,
  ].join('\n');

  const safeUrl = escapeHtmlStrict(p.leadsUrl);
  const safePlan = escapeHtmlStrict(p.planName);
  const safeDate = escapeHtmlStrict(date);
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const labelStyle = 'padding:10px 14px;font-size:13px;color:#6B7280;border-bottom:1px solid #E5E7EB';
  const valueStyle = 'padding:10px 14px;font-size:13px;font-weight:600;color:#111827;text-align:right;border-bottom:1px solid #E5E7EB';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtmlStrict(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#F3F4F6">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtmlStrict(summaryLine)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F3F4F6" style="background:#F3F4F6">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;font-family:${font}">
<tr><td bgcolor="#0B0F19" style="background:#0B0F19;padding:20px 28px;border-radius:12px 12px 0 0">
<span style="color:#FFFFFF;font-size:18px;font-weight:700;letter-spacing:-0.01em">ScalePods</span>
<span style="color:#9CA3AF;font-size:12px;margin-left:8px">Lead Retention Notice</span>
</td></tr>
<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;padding:30px 28px 28px;border:1px solid #E5E7EB;border-top:0;border-radius:0 0 12px 12px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:14px">
<tr><td bgcolor="#FEF3C7" style="background:#FEF3C7;color:#92400E;font-size:12px;font-weight:600;padding:4px 10px;border-radius:999px">Action recommended before ${safeDate}</td></tr>
</table>
<h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;font-weight:600;color:#111827">${escapeHtmlStrict(`${n} unused ${leadWord} scheduled for removal`)}</h1>
<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#374151">${escapeHtmlStrict(summaryLine)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #E5E7EB;border-radius:8px;border-collapse:separate;border-spacing:0;overflow:hidden;margin-bottom:20px">
<tr><td style="${labelStyle}">Leads affected</td><td style="${valueStyle}">${escapeHtmlStrict(n)} ${leadWord}</td></tr>
<tr><td style="${labelStyle}">Removal date</td><td style="${valueStyle}">${safeDate} (UTC)</td></tr>
<tr><td style="${labelStyle}">${p.planEnded ? 'Plan that ended' : 'Current plan'}</td><td style="${valueStyle}">${safePlan}</td></tr>
<tr><td style="padding:10px 14px;font-size:13px;color:#6B7280">Retention window</td><td style="padding:10px 14px;font-size:13px;font-weight:600;color:#111827;text-align:right">${p.retentionDays} days idle</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F9FAFB" style="background:#F9FAFB;border:1px solid #E5E7EB;border-radius:8px;margin-bottom:24px">
<tr><td style="padding:14px 16px">
<p style="margin:0 0 6px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#374151">What is always kept</p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#4B5563">Leads in any <strong>campaign</strong> or <strong>list</strong>, and any lead linked to a <strong>deal</strong>, <strong>task</strong>, <strong>email conversation</strong>, or <strong>call</strong> are never auto-removed.</p>
</td></tr>
</table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:20px">
<tr><td bgcolor="#2563EB" style="background:#2563EB;border-radius:8px">
<a href="${safeUrl}" target="_blank" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:600;line-height:1.2;color:#FFFFFF;text-decoration:none">Review &amp; keep leads</a>
</td></tr>
</table>
<p style="margin:0;font-size:12.5px;line-height:1.6;color:#6B7280">${escapeHtmlStrict(ruleLine)} Add the leads you want to retain to a campaign or list before ${safeDate}.</p>
</td></tr>
<tr><td align="center" style="padding:18px 16px 0;font-size:12px;line-height:1.6;color:#6B7280">
Automated workspace notification from ScalePods &middot; <a href="${safeUrl}" style="color:#6B7280;text-decoration:underline">Open Leads CRM</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  return { subject, text, html };
}

export interface WorkspaceCleanupResult {
  workspaceId: string;
  planSlug: string;
  retentionDays: number;
  noticeSent?: { due: number; removeOn: number };
  noticeError?: string;
  removed: number;
  /** Saved Lead Discovery results removed. */
  searchesRemoved?: number;
  skipped?: 'disabled' | 'no_owner_email' | 'paying';
}

export interface LeadCleanupDeps {
  now?: number;
  enabled?: boolean;
  /** Must throw when billing can't be read, so nothing is removed on a failed lookup. */
  getStorage?: (workspaceId: string, now: number) => Promise<LeadStorage>;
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
  const enabled = deps.enabled ?? isLeadCleanupEnabled();
  const storage: LeadStorage =
    enabled && deps.getStorage ? await deps.getStorage(workspaceId, now) : { paying: true, planSlug: 'free', endedAt: null };
  const planSlug = storage.planSlug;
  const retentionDays = leadRetentionDays(planSlug);
  const result: WorkspaceCleanupResult = { workspaceId, planSlug, retentionDays, removed: 0 };
  if (!enabled) {
    result.skipped = 'disabled';
    return result;
  }
  if (storage.paying) {
    result.skipped = 'paying';
    return result;
  }
  const { endedAt } = storage;
  // The period after a paid plan ends hasn't got close yet: no notice, nothing removed.
  if (endedAt !== null && now + NOTICE_DAYS * DAY_MS < endedAt + retentionDays * DAY_MS) return result;
  const windowOver = endedAt === null || now >= endedAt + retentionDays * DAY_MS;

  let notice = await latestNotice(admin, workspaceId);
  // A notice from before the plan ended named leads under the old terms.
  if (notice && endedAt !== null && notice.sentAt < endedAt) notice = null;

  if (windowOver) {
    const { data, error } = await admin
      .from(SEARCH_RESULTS_TABLE)
      .delete()
      .eq('workspace_id', workspaceId)
      .neq('state', 'running')
      .lt('updated_at', new Date(now - retentionDays * DAY_MS).toISOString())
      .select('job_id');
    if (!error && Array.isArray(data)) result.searchesRemoved = data.length;
  }

  const cutoff = windowOver ? deletionCutoff(notice, now, retentionDays) : null;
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
  // The first removal comes NOTICE_DAYS from now, or later if the oldest lead or the ended
  // plan is still inside its period.
  const removeOn = Math.max(
    now + NOTICE_DAYS * DAY_MS,
    (oldest ?? now) + retentionDays * DAY_MS,
    endedAt === null ? 0 : endedAt + retentionDays * DAY_MS
  );
  const planName = BILLING_PLANS[planSlug as BillingPlanSlug]?.name || 'current';
  const mail = buildLeadCleanupNoticeEmail({
    planEnded: endedAt !== null,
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
  deps: { now?: number; enabled?: boolean; getStorage?: LeadCleanupDeps['getStorage'] } = {}
): Promise<{ due: number; removeOn: string; retentionDays: number; planEnded: boolean } | null> {
  if (!(deps.enabled ?? isLeadCleanupEnabled()) || !deps.getStorage) return null;
  const now = deps.now ?? Date.now();
  const notice = await latestNotice(admin, workspaceId);
  if (!notice) return null;
  const storage = await deps.getStorage(workspaceId, now);
  if (storage.paying || (storage.endedAt !== null && notice.sentAt < storage.endedAt)) return null;
  const retentionDays = leadRetentionDays(storage.planSlug);
  const staleBefore = Math.min(notice.coversBefore, now + NOTICE_DAYS * DAY_MS - retentionDays * DAY_MS);
  const { due, oldest } = await summary(admin, workspaceId, staleBefore);
  if (due <= 0) return null;
  const removeOn = Math.max(
    notice.sentAt + NOTICE_DAYS * DAY_MS,
    (oldest ?? now) + retentionDays * DAY_MS,
    storage.endedAt === null ? 0 : storage.endedAt + retentionDays * DAY_MS,
    now
  );
  return { due, removeOn: new Date(removeOn).toISOString(), retentionDays, planEnded: storage.endedAt !== null };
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
