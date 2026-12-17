/**
 * "View as customer" for the developer portal: a read-only mirror of what one customer
 * workspace sees on its main screens (home dashboard numbers, plan and usage, inboxes,
 * campaigns, latest replies), built on the server with the same helpers the customer's
 * own pages use where they exist. It never signs in as the customer and never writes.
 *
 * Access is a short session: opening the view (with a ticket and a reason) returns a
 * signed token bound to the admin, the workspace and an expiry. Every open and refresh
 * goes through withAdminAction, so each one is in the audit log.
 */
import crypto from 'node:crypto';
import { getUnsubscribeSecret } from '../config';
import { maskEmail } from './mask';

/** How long a view lasts. The clock starts when the admin opens the view, not when the ticket was created. */
export const CUSTOMER_VIEW_DURATION_MINUTES = [30, 60, 120, 240] as const;
export const CUSTOMER_VIEW_DEFAULT_MINUTES = 60;
export const CUSTOMER_VIEW_TTL_MS = CUSTOMER_VIEW_DEFAULT_MINUTES * 60 * 1000;
/** A view can be extended, but never past this long after it was first opened; after that, open a new one. */
export const CUSTOMER_VIEW_MAX_SESSION_MS = 8 * 60 * 60 * 1000;

/** Accepts only the offered lengths; anything else falls back to the default. */
export function customerViewMinutes(input: unknown): number {
  const n = typeof input === 'string' ? Number(input) : input;
  return (CUSTOMER_VIEW_DURATION_MINUTES as readonly number[]).includes(n as number) ? (n as number) : CUSTOMER_VIEW_DEFAULT_MINUTES;
}
const TOKEN_VERSION = 'cv1';
const TOKEN_CONTEXT = 'admin-customer-view.v1';

interface TokenPayload {
  v: typeof TOKEN_VERSION;
  a: string; // admin user id
  w: string; // workspace id
  s: string; // view session id
  exp: number; // epoch ms
  o?: number; // epoch ms the view was first opened (caps extensions)
}

function signingSecret(): string {
  const dedicated = process.env.ADMIN_VIEW_TOKEN_SECRET?.trim();
  return dedicated || getUnsubscribeSecret();
}

function sign(payloadB64: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`${TOKEN_CONTEXT}.${payloadB64}`).digest('base64url');
}

export function createCustomerViewToken(params: {
  adminUserId: string;
  workspaceId: string;
  nowMs?: number;
  ttlMs?: number;
  secret?: string;
  /** Extending an existing view: keep its session id and first-opened time. */
  sessionId?: string;
  openedAtMs?: number;
}): { token: string; sessionId: string; expiresAt: string; openedAt: string } {
  const nowMs = params.nowMs ?? Date.now();
  const openedAtMs = params.openedAtMs ?? nowMs;
  const exp = Math.min(nowMs + (params.ttlMs ?? CUSTOMER_VIEW_TTL_MS), openedAtMs + CUSTOMER_VIEW_MAX_SESSION_MS);
  const sessionId = params.sessionId ?? crypto.randomUUID();
  const payload: TokenPayload = { v: TOKEN_VERSION, a: params.adminUserId, w: params.workspaceId, s: sessionId, exp, o: openedAtMs };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const token = `${payloadB64}.${sign(payloadB64, params.secret ?? signingSecret())}`;
  return { token, sessionId, expiresAt: new Date(exp).toISOString(), openedAt: new Date(openedAtMs).toISOString() };
}

export type CustomerViewTokenCheck =
  | { ok: true; sessionId: string; expiresAt: string; expiresAtMs: number; openedAtMs: number }
  | { ok: false; code: 'INVALID' | 'EXPIRED' | 'WRONG_ADMIN' | 'WRONG_WORKSPACE' };

export function verifyCustomerViewToken(
  token: string | null | undefined,
  expected: { adminUserId: string; workspaceId: string },
  nowMs: number = Date.now(),
  secret?: string
): CustomerViewTokenCheck {
  if (typeof token !== 'string' || token.length > 2000) return { ok: false, code: 'INVALID' };
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, code: 'INVALID' };
  const expectedSig = sign(parts[0], secret ?? signingSecret());
  const a = Buffer.from(parts[1], 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, code: 'INVALID' };
  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return { ok: false, code: 'INVALID' };
  }
  if (payload?.v !== TOKEN_VERSION || typeof payload.exp !== 'number') return { ok: false, code: 'INVALID' };
  if (payload.a !== expected.adminUserId) return { ok: false, code: 'WRONG_ADMIN' };
  if (payload.w !== expected.workspaceId) return { ok: false, code: 'WRONG_WORKSPACE' };
  if (nowMs >= payload.exp) return { ok: false, code: 'EXPIRED' };
  const openedAtMs = typeof payload.o === 'number' ? payload.o : payload.exp - CUSTOMER_VIEW_TTL_MS;
  return { ok: true, sessionId: payload.s, expiresAt: new Date(payload.exp).toISOString(), expiresAtMs: payload.exp, openedAtMs };
}

// ---------------------------------------------------------------------------
// The view itself
// ---------------------------------------------------------------------------

export interface CustomerViewInbox {
  email: string;
  statusLabel: 'Connected' | 'Needs reconnect' | 'Paused' | 'Over plan limit';
  detail: string | null;
  sentToday: number;
  dailyLimit: number | null;
}

export interface CustomerViewCampaign {
  id: string;
  name: string;
  status: string;
  pauseReason: string | null;
  leads: number;
  contacted: number;
  replied: number;
}

export interface CustomerViewReply {
  from: string; // masked
  subject: string;
  at: string;
  unread: boolean;
}

export interface CustomerView {
  workspace: { id: string; name: string | null };
  plan: { name: string; statusLabel: string; badge: string };
  usage: {
    leadsUsed: number;
    leadsMax: number | null;
    inboxesUsed: number;
    inboxesMax: number | null;
    monthlyEmailsUsed: number;
    monthlyEmailsMax: number | null;
  };
  dashboard: Record<string, unknown> | null;
  inboxes: CustomerViewInbox[];
  campaigns: CustomerViewCampaign[];
  recentReplies: CustomerViewReply[];
  checksFailed: string[];
  generatedAt: string;
}

export interface CustomerViewDeps {
  /** The customer's own home dashboard numbers (lib/platform/dashboard-overview). */
  overview: (workspaceId: string) => Promise<{ email: Record<string, unknown> } | Record<string, any>>;
  /** The customer's plan and usage (getWorkspaceEntitlements). */
  entitlements: (workspaceId: string) => Promise<any>;
}

const CAMPAIGN_LIMIT = 15;
const REPLY_LIMIT = 10;
const CAMPAIGN_MAIL_FILTER = 'campaign_lead_id.not.is.null,campaign_id.not.is.null';

const isUnlimited = (n: unknown) => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n >= 1e9;

export function subscriptionStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case 'active':
    case 'authenticated':
      return 'Active';
    case 'pending':
      return 'Payment pending';
    case 'halted':
      return 'Payment failed';
    case 'cancelled':
    case 'completed':
    case 'expired':
      return 'Ended';
    case 'free':
    case null:
    case undefined:
    case '':
      return 'Free';
    default:
      return String(status);
  }
}

export function inboxStatus(
  row: { is_active?: boolean | null; connection_status?: string | null; status?: string | null; pause_reason?: string | null; last_error?: string | null; id: string },
  overLimitIds: Set<string>
): Pick<CustomerViewInbox, 'statusLabel' | 'detail'> {
  if (overLimitIds.has(row.id)) return { statusLabel: 'Over plan limit', detail: 'More inboxes than the plan allows, so this one is paused.' };
  if (row.connection_status === 'needs_reconnect' || row.status === 'needs_reconnect') {
    return { statusLabel: 'Needs reconnect', detail: (row.last_error || '').slice(0, 200) || null };
  }
  if (row.is_active === false) return { statusLabel: 'Paused', detail: (row.pause_reason || '').slice(0, 200) || null };
  return { statusLabel: 'Connected', detail: null };
}

export async function buildCustomerView(
  db: any,
  workspaceId: string,
  deps: CustomerViewDeps,
  now: Date = new Date()
): Promise<CustomerView> {
  const checksFailed: string[] = [];
  const attempt = async <T,>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch {
      checksFailed.push(label);
      return fallback;
    }
  };
  const must = <T,>(res: { data: T | null; error: any }): T => {
    if (res.error) throw new Error(res.error.message || 'query failed');
    return (res.data ?? ([] as unknown)) as T;
  };

  const [ws, ent, overview, inboxRows, campaignRows, replyRows] = await Promise.all([
    attempt('workspace', async () => must<any>(await db.from('workspaces').select('id, name').eq('id', workspaceId).maybeSingle()), null),
    attempt('plan and usage', () => deps.entitlements(workspaceId), null),
    attempt('dashboard numbers', () => deps.overview(workspaceId), null),
    attempt('inboxes', async () =>
      must<any[]>(
        await db
          .from('email_accounts')
          .select('id, email, is_active, status, connection_status, pause_reason, last_error, emails_sent_today, daily_send_limit, created_at')
          .eq('workspace_id', workspaceId)
          .order('created_at', { ascending: true })
      ), [] as any[]),
    attempt('campaigns', async () =>
      must<any[]>(
        await db
          .from('campaigns')
          .select('id, name, status, pause_reason, updated_at')
          .eq('workspace_id', workspaceId)
          .order('updated_at', { ascending: false })
          .limit(CAMPAIGN_LIMIT)
      ), [] as any[]),
    attempt('latest replies', async () =>
      must<any[]>(
        await db
          .from('messages')
          .select('from_email, subject, created_at, is_read')
          .eq('workspace_id', workspaceId)
          .eq('direction', 'inbound')
          .or(CAMPAIGN_MAIL_FILTER)
          .order('created_at', { ascending: false })
          .limit(REPLY_LIMIT)
      ), [] as any[]),
  ]);

  const overLimitIds = new Set<string>((ent?.over_limit_inboxes?.paused_account_ids as string[]) || []);
  const inboxes: CustomerViewInbox[] = inboxRows.map((r: any) => ({
    email: String(r.email || ''),
    ...inboxStatus(r, overLimitIds),
    sentToday: Number(r.emails_sent_today || 0),
    dailyLimit: typeof r.daily_send_limit === 'number' ? r.daily_send_limit : null,
  }));

  const count = async (build: (q: any) => any): Promise<number> => {
    const res = await build(db.from('campaign_leads').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId));
    if (res.error) throw new Error(res.error.message || 'count failed');
    return Number(res.count || 0);
  };
  const campaigns: CustomerViewCampaign[] = await Promise.all(
    campaignRows.map(async (c: any) => {
      const [leads, contacted, replied] = await Promise.all([
        attempt(`leads for ${c.name || c.id}`, () => count((q) => q.eq('campaign_id', c.id)), 0),
        attempt(`sent for ${c.name || c.id}`, () => count((q) => q.eq('campaign_id', c.id).not('sent_at', 'is', null)), 0),
        attempt(`replies for ${c.name || c.id}`, () => count((q) => q.eq('campaign_id', c.id).not('replied_at', 'is', null)), 0),
      ]);
      return {
        id: String(c.id),
        name: String(c.name || 'Untitled campaign'),
        status: String(c.status || 'draft'),
        pauseReason: c.pause_reason ? String(c.pause_reason).slice(0, 200) : null,
        leads,
        contacted,
        replied,
      };
    })
  );

  const recentReplies: CustomerViewReply[] = replyRows.map((m: any) => ({
    from: maskEmail(m.from_email),
    subject: String(m.subject || '(no subject)').slice(0, 160),
    at: String(m.created_at || ''),
    unread: m.is_read === false,
  }));

  const planName = String(ent?.effective_plan?.name || 'Free');
  const statusLabel = subscriptionStatusLabel(ent?.subscription?.subscription_status);
  const usage = ent?.usage || {};
  const lim = (n: unknown) => (isUnlimited(n) ? null : Number(n));

  return {
    workspace: { id: workspaceId, name: ws?.name ?? null },
    plan: { name: planName, statusLabel, badge: `${planName} plan · ${statusLabel}` },
    usage: {
      leadsUsed: Number(usage.active_leads_used || 0),
      leadsMax: lim(usage.active_leads_max),
      inboxesUsed: Number(usage.inboxes_used || 0),
      inboxesMax: lim(usage.inboxes_max),
      monthlyEmailsUsed: Number(usage.monthly_emails_used || 0),
      monthlyEmailsMax: lim(usage.monthly_emails_max),
    },
    dashboard: overview && typeof overview === 'object' && 'email' in overview ? (overview as any).email : null,
    inboxes,
    campaigns,
    recentReplies,
    checksFailed,
    generatedAt: now.toISOString(),
  };
}
