/**
 * Daily attention digest: one morning e-mail to the ScalePods team listing every customer
 * workspace that needs someone, worst first, plus support tickets waiting on the team.
 *
 * Built from the same checks as the overview's "Customers needing attention" card
 * (./attention.ts). Sent once a day from the background tick after DIGEST_HOUR in
 * DIGEST_TIME_ZONE, guarded by a database lock so two schedulers can never send it twice.
 * On a day when nothing needs anyone, nothing is sent.
 */

import { getLocalParts } from '../schedule-engine';
import type { AttentionWorkspace, PlatformAttention } from './attention';

type Db = { from: (table: string) => any };

export const DIGEST_TIME_ZONE = 'Asia/Kolkata';
export const DIGEST_HOUR = 9;
export const DIGEST_MAX_WORKSPACES = 15;
const LOCK_TTL_SECONDS = 26 * 3600;

export interface DigestTickets {
  /** Open or being worked on: waiting on the team. */
  waitingOnTeam: number;
  oldestWaitingAt: string | null;
}

export interface DigestMail {
  subject: string;
  text: string;
  html: string;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const oneLine = (v: unknown, max = 120) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);

export function digestLocalDate(now: Date, timeZone = DIGEST_TIME_ZONE): string {
  const p = getLocalParts(now, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** True once the local clock has reached the digest hour today. */
export function digestHourReached(now: Date, hour = DIGEST_HOUR, timeZone = DIGEST_TIME_ZONE): boolean {
  return getLocalParts(now, timeZone).hour >= hour;
}

export function digestLockKey(localDate: string): string {
  return `admin_attention_digest:${localDate}`;
}

function ageText(iso: string | null, now: Date): string {
  if (!iso) return '';
  const hours = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 3600_000));
  if (hours < 1) return 'under an hour';
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  return `${Math.round(hours / 24)} days`;
}

function engineAgo(iso: string | null, now: Date): string {
  if (!iso) return 'no run on record';
  const mins = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  return mins < 120 ? `last ran ${mins} min ago` : `last ran ${Math.round(mins / 60)} hours ago`;
}

function rank(a: AttentionWorkspace, b: AttentionWorkspace) {
  return b.critical - a.critical || b.warning - a.warning || b.info - a.info || a.name.localeCompare(b.name);
}

/**
 * The digest e-mail, or null when there is nothing for anyone to do
 * (engine running, no workspace with a critical or warning issue, no ticket waiting).
 * Workspaces with only "info" items (e.g. AI replies waiting) are listed but never trigger a send alone.
 */
export function buildAttentionDigest(
  attention: PlatformAttention,
  tickets: DigestTickets | null,
  opts: { appUrl?: string; now?: Date; force?: boolean } = {}
): DigestMail | null {
  const now = opts.now ?? new Date();
  const appUrl = (opts.appUrl ?? '').replace(/\/$/, '');
  const ranked = attention.workspaces.slice().sort(rank);
  const urgent = ranked.filter((w) => w.critical > 0 || w.warning > 0);
  const ticketCount = tickets?.waitingOnTeam ?? 0;
  const engineDown = attention.engine.stale;

  if (!opts.force && !engineDown && urgent.length === 0 && ticketCount === 0) return null;

  const shown = ranked.slice(0, DIGEST_MAX_WORKSPACES);
  const more = ranked.length - shown.length;
  const date = digestLocalDate(now);

  const headline: string[] = [];
  if (engineDown) headline.push('email engine stopped');
  if (urgent.length) headline.push(`${urgent.length} workspace${urgent.length === 1 ? '' : 's'} need${urgent.length === 1 ? 's' : ''} you`);
  if (ticketCount) headline.push(`${ticketCount} ticket${ticketCount === 1 ? '' : 's'} waiting`);
  const subject = `ScalePods daily check ${date}: ${headline.length ? headline.join(', ') : 'all clear'}`;

  const link = (path: string) => (appUrl ? `${appUrl}${path}` : path);
  // a workspace whose trouble is all WhatsApp opens its WhatsApp checks
  const wsLink = (w: AttentionWorkspace) =>
    link(`/admin/${w.issues.every((i) => i.channel === 'whatsapp') ? 'whatsapp' : 'email'}/workspaces/${encodeURIComponent(w.workspaceId)}?tab=diagnose`);

  // ---- plain text ----
  const lines: string[] = [];
  if (engineDown) {
    lines.push(`The email engine has stopped (${engineAgo(attention.engine.lastTickAt, now)}). Nothing sends or syncs until it runs again. Check the Supabase job scalepods-email-tick first.`, '');
  }
  if (ticketCount) {
    const age = tickets?.oldestWaitingAt ? ` The oldest has waited ${ageText(tickets.oldestWaitingAt, now)}.` : '';
    lines.push(`${ticketCount} support ticket${ticketCount === 1 ? ' is' : 's are'} waiting on the team.${age} ${link('/admin/email/tickets')}`, '');
  }
  if (shown.length) {
    lines.push('Workspaces, worst first:');
    shown.forEach((w, i) => {
      lines.push(`${i + 1}. ${oneLine(w.name, 80)}: ${w.issues.map((x) => x.label).join('; ')}`);
      lines.push(`   ${wsLink(w)}`);
    });
    if (more > 0) lines.push(`And ${more} more on the admin overview.`);
  } else {
    lines.push('No customer workspace has an open issue.');
  }
  if (attention.checksFailed.length) {
    lines.push('', `Some checks could not run: ${attention.checksFailed.map((c) => oneLine(c, 80)).join('; ')}`);
  }
  if (attention.truncated.length) {
    lines.push('', `Some lists were cut at their limit: ${attention.truncated.join(', ')}`);
  }
  lines.push('', `Open the admin overview: ${link('/admin/email')}`);
  const text = lines.join('\n');

  // ---- html ----
  const tone = (s: string) =>
    s === 'critical' ? 'background:#FEE2E2;color:#991B1B' : s === 'warning' ? 'background:#FEF3C7;color:#92400E' : 'background:#F3F4F6;color:#374151';
  const chips = (w: AttentionWorkspace) =>
    w.issues
      .map((x) => `<span style="display:inline-block;margin:2px 4px 2px 0;padding:2px 8px;border-radius:999px;font-size:12px;${tone(x.severity)}">${esc(x.label)}</span>`)
      .join('');
  const p = (html: string) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#374151">${html}</p>`;
  let inner = '';
  if (engineDown) {
    inner += `<div style="margin:0 0 12px;padding:12px 14px;border-radius:10px;background:#FEE2E2;color:#991B1B;font-size:14px;line-height:1.5"><strong>The email engine has stopped</strong> (${esc(engineAgo(attention.engine.lastTickAt, now))}). Nothing sends or syncs until it runs again. Check the Supabase job <code>scalepods-email-tick</code> first.</div>`;
  }
  if (ticketCount) {
    const age = tickets?.oldestWaitingAt ? ` The oldest has waited ${esc(ageText(tickets.oldestWaitingAt, now))}.` : '';
    inner += p(`<strong>${ticketCount} support ticket${ticketCount === 1 ? ' is' : 's are'} waiting on the team.</strong>${age} <a href="${esc(link('/admin/email/tickets'))}" style="color:#7C3AED">Open tickets</a>`);
  }
  if (shown.length) {
    inner += `<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 12px">${shown
      .map(
        (w) =>
          `<tr><td style="padding:10px 0;border-top:1px solid #E5E7EB;vertical-align:top"><a href="${esc(wsLink(w))}" style="font-size:14px;font-weight:bold;color:#111827;text-decoration:none">${esc(oneLine(w.name, 80))}</a><div style="margin-top:4px">${chips(w)}</div></td></tr>`
      )
      .join('')}</table>`;
    if (more > 0) inner += p(`And ${more} more on the admin overview.`);
  } else {
    inner += p('No customer workspace has an open issue.');
  }
  if (attention.checksFailed.length) {
    inner += p(`<span style="color:#6B7280;font-size:13px">Some checks could not run: ${esc(attention.checksFailed.map((c) => oneLine(c, 80)).join('; '))}</span>`);
  }
  const button = `<p style="margin:16px 0 0"><a href="${esc(link('/admin/email'))}" style="background:#7C3AED;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:14px">Open the admin overview</a></p>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;background:#F5F7FA;padding:24px"><div style="max-width:620px;margin:0 auto;background:#fff;border-radius:14px;padding:28px;border:1px solid #E5E7EB"><p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7C3AED;font-weight:bold">Daily check · ${esc(date)}</p><h2 style="margin:0 0 14px;font-size:20px;color:#111827">${esc(headline.length ? headline.join(', ') : 'All clear')}</h2>${inner}${button}</div></div>`;

  return { subject: oneLine(subject, 200), text, html };
}

export async function loadDigestTickets(db: Db): Promise<DigestTickets | null> {
  try {
    const { data, count, error } = await db
      .from('support_tickets')
      .select('id, created_at', { count: 'exact' })
      .in('status', ['open', 'in_progress'])
      .order('created_at', { ascending: true })
      .limit(1);
    if (error) return null;
    const rows = Array.isArray(data) ? data : [];
    return { waitingOnTeam: typeof count === 'number' ? count : rows.length, oldestWaitingAt: rows[0]?.created_at || null };
  } catch {
    return null;
  }
}

export interface DigestRunDeps {
  now?: Date;
  /** Today's lock: true means this caller may send today's digest. */
  acquireLock: (key: string, ttlSeconds: number) => Promise<boolean>;
  loadAttention: () => Promise<PlatformAttention>;
  loadTickets: () => Promise<DigestTickets | null>;
  send: (mail: DigestMail & { to: string[] }) => Promise<boolean>;
  recipients: string[];
  appUrl?: string;
  hour?: number;
}

export type DigestRunResult =
  | { sent: true; date: string; recipients: number }
  | { sent: false; date: string; reason: 'too_early' | 'already_done' | 'no_recipients' | 'nothing_to_report' | 'send_failed' | 'error'; error?: string };

const DONE_KEY = '__scalepods_admin_digest_done_date__';

/** Called on every background tick. Cheap until the digest hour; sends at most once a day. */
export async function maybeSendAttentionDigest(deps: DigestRunDeps): Promise<DigestRunResult> {
  const now = deps.now ?? new Date();
  const date = digestLocalDate(now);
  const g = globalThis as Record<string, unknown>;
  if (!digestHourReached(now, deps.hour ?? DIGEST_HOUR)) return { sent: false, date, reason: 'too_early' };
  if (g[DONE_KEY] === date) return { sent: false, date, reason: 'already_done' };
  const recipients = deps.recipients.filter((r) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(r));
  if (!recipients.length) return { sent: false, date, reason: 'no_recipients' };

  try {
    const got = await deps.acquireLock(digestLockKey(date), LOCK_TTL_SECONDS);
    g[DONE_KEY] = date; // either we send it now or another caller already took today's
    if (!got) return { sent: false, date, reason: 'already_done' };

    const [attention, tickets] = await Promise.all([deps.loadAttention(), deps.loadTickets()]);
    const mail = buildAttentionDigest(attention, tickets, { appUrl: deps.appUrl, now });
    if (!mail) return { sent: false, date, reason: 'nothing_to_report' };
    const ok = await deps.send({ ...mail, to: recipients });
    return ok ? { sent: true, date, recipients: recipients.length } : { sent: false, date, reason: 'send_failed' };
  } catch (err) {
    return { sent: false, date, reason: 'error', error: err instanceof Error ? err.message : String(err) };
  }
}

/** For tests: forget that today's digest was handled in this process. */
export function resetDigestMemoryForTests() {
  delete (globalThis as Record<string, unknown>)[DONE_KEY];
}
