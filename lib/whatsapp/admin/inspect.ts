/**
 * Data for the WhatsApp side of the developer portal: the workspace page and the overview list.
 * Reads only. Phone numbers of leads are masked unless the admin asks to see them (audited),
 * message text is never read, and no token or PIN column is selected.
 */
import { maskName } from '@/lib/email/admin/mask';
import { CONNECTION_COLS } from './diagnose';

type Db = { from: (table: string) => any };

const DAY = 24 * 3600_000;
const ROW_CAP = 5000;

export function maskPhone(phone: string | null | undefined): string {
  const clean = String(phone || '').trim();
  return clean.length < 6 ? '***' : `${clean.slice(0, 3)}******${clean.slice(-2)}`;
}

const must = <T>(res: { data: T | null; error: any }, what: string): T => {
  if (res.error) throw new Error(`${what}: ${res.error.message || 'query failed'}`);
  return (res.data ?? []) as T;
};

export async function workspaceLeads(db: Db, workspaceId: string, opts: { reveal: boolean }) {
  const rows = must<any[]>(
    await db
      .from('leads')
      .select('id, phone_e164, first_name, last_name, company, whatsapp_status, created_at')
      .eq('workspace_id', workspaceId)
      .not('phone_e164', 'is', null)
      .order('created_at', { ascending: false })
      .limit(100),
    'leads'
  );
  return rows.map((l) => ({
    id: l.id,
    phone: opts.reveal ? l.phone_e164 : maskPhone(l.phone_e164),
    first_name: l.first_name || null,
    last_name: opts.reveal ? l.last_name || null : maskName(l.last_name),
    company: l.company || null,
    whatsapp_status: l.whatsapp_status || null,
    created_at: l.created_at,
    pii_masked: !opts.reveal,
  }));
}

export async function inspectWhatsApp(db: Db, opsDb: Db, workspaceId: string) {
  const [numbers, templates, campaigns, messages, errors, history, leads] = await Promise.all([
    db.from('whatsapp_connections').select(CONNECTION_COLS).eq('workspace_id', workspaceId),
    db.from('whatsapp_templates').select('id, name, language, category, status, rejected_reason, synced_at').eq('workspace_id', workspaceId).order('name', { ascending: true }).limit(300),
    db
      .from('campaigns')
      .select('id, name, status, timezone, send_window_start, send_window_end, pause_reason, created_at')
      .eq('workspace_id', workspaceId)
      .eq('channel', 'whatsapp')
      .order('created_at', { ascending: false })
      .limit(50),
    db
      .from('channel_messages')
      .select('id, campaign_id, direction, status, message_type, error, sent_at, created_at')
      .eq('workspace_id', workspaceId)
      .eq('channel', 'whatsapp')
      .order('created_at', { ascending: false })
      .limit(100),
    opsDb
      .from('error_events')
      .select('id, user_id, source, route, status_code, error_code, message, correlation_id, metadata, created_at')
      .eq('workspace_id', workspaceId)
      .ilike('route', '%whatsapp%')
      .order('created_at', { ascending: false })
      .limit(100),
    opsDb
      .from('admin_audit_logs')
      .select('id, admin_email, action, ticket_id, reason, created_at')
      .eq('target_workspace_id', workspaceId)
      .ilike('action', 'admin.whatsapp.%')
      .order('created_at', { ascending: false })
      .limit(100),
    workspaceLeads(db, workspaceId, { reveal: false }),
  ]);
  return {
    numbers: must<any[]>(numbers, 'numbers').map((n) => ({ ...n, payment: n.payment ? { has_payment_method: n.payment.has_payment_method ?? null } : null })),
    templates: must<any[]>(templates, 'templates'),
    campaigns: must<any[]>(campaigns, 'campaigns'),
    messages: must<any[]>(messages, 'messages'),
    error_events: must<any[]>(errors, 'errors'),
    history: must<any[]>(history, 'history'),
    leads,
  };
}

export interface WhatsAppDirectoryRow {
  id: string;
  name: string;
  owner_id: string;
  created_at: string;
  numbers_total: number;
  numbers_connected: number;
  numbers_broken: number;
  active_campaigns: number;
  sent_24h: number;
  failed_24h: number;
  error_count_24h: number;
}

/** Workspaces that use WhatsApp (a number or a WhatsApp campaign), with the platform totals. */
export async function whatsappOverview(db: Db, opsDb: Db, now: Date = new Date()) {
  const since = new Date(now.getTime() - DAY).toISOString();
  const [numbers, campaigns, messages, errors, heartbeats] = await Promise.all([
    db.from('whatsapp_connections').select('workspace_id, status').limit(ROW_CAP),
    db.from('campaigns').select('workspace_id, status').eq('channel', 'whatsapp').limit(ROW_CAP),
    db.from('channel_messages').select('workspace_id, direction, status').eq('channel', 'whatsapp').gte('created_at', since).limit(ROW_CAP),
    opsDb
      .from('error_events')
      .select('id, workspace_id, source, route, status_code, error_code, message, created_at')
      .ilike('route', '%whatsapp%')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(150),
    opsDb.from('worker_heartbeats').select('worker_name, last_seen_at, status').eq('worker_name', 'cron_tick').limit(1),
  ]);

  const stats = new Map<string, Omit<WhatsAppDirectoryRow, 'id' | 'name' | 'owner_id' | 'created_at'>>();
  const of = (ws: string) => {
    let s = stats.get(ws);
    if (!s) stats.set(ws, (s = { numbers_total: 0, numbers_connected: 0, numbers_broken: 0, active_campaigns: 0, sent_24h: 0, failed_24h: 0, error_count_24h: 0 }));
    return s;
  };
  for (const n of must<any[]>(numbers, 'numbers')) {
    const s = of(n.workspace_id);
    s.numbers_total++;
    if (n.status === 'active') s.numbers_connected++;
    else if (n.status !== 'disconnected') s.numbers_broken++;
  }
  for (const c of must<any[]>(campaigns, 'campaigns')) {
    const s = of(c.workspace_id);
    if (c.status === 'active') s.active_campaigns++;
  }
  let sent = 0;
  let failed = 0;
  let received = 0;
  const messageRows = must<any[]>(messages, 'messages');
  for (const m of messageRows) {
    if (m.direction === 'inbound') received++;
    else if (m.status === 'failed') failed++;
    else sent++;
    if (m.direction === 'outbound' && stats.has(m.workspace_id)) of(m.workspace_id)[m.status === 'failed' ? 'failed_24h' : 'sent_24h']++;
  }
  const errorRows = must<any[]>(errors, 'errors');
  for (const e of errorRows) if (e.workspace_id && stats.has(e.workspace_id)) of(e.workspace_id).error_count_24h++;

  const ids = Array.from(stats.keys());
  const workspaces = ids.length
    ? must<any[]>(await db.from('workspaces').select('id, name, owner_id, created_at').in('id', ids), 'workspaces')
    : [];
  const rows: WhatsAppDirectoryRow[] = workspaces
    .map((w) => ({ id: w.id, name: w.name || 'Unnamed workspace', owner_id: w.owner_id, created_at: w.created_at, ...of(w.id) }))
    .sort((a, b) => b.numbers_broken - a.numbers_broken || b.error_count_24h - a.error_count_24h || a.name.localeCompare(b.name));
  const names = new Map(workspaces.map((w) => [w.id, w.name]));

  const hb = must<any[]>(heartbeats, 'heartbeats')[0] ?? null;
  return {
    totals: {
      workspaces: rows.length,
      numbers_connected: rows.reduce((n, r) => n + r.numbers_connected, 0),
      numbers_total: rows.reduce((n, r) => n + r.numbers_total, 0),
      active_campaigns: rows.reduce((n, r) => n + r.active_campaigns, 0),
      sent_24h: sent,
      failed_24h: failed,
      received_24h: received,
      capped: messageRows.length >= ROW_CAP,
    },
    engine: { lastTickAt: hb?.last_seen_at ?? null, status: hb?.status ?? null },
    workspaces: rows,
    recent_errors: errorRows.slice(0, 12).map((e) => ({ ...e, workspace_name: names.get(e.workspace_id) || 'Unknown workspace' })),
  };
}
