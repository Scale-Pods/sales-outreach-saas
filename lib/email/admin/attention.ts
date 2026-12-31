/**
 * "Needs attention" across every customer workspace, for the developer portal overview.
 *
 * Same checks as the per-workspace Diagnose tab (./diagnose.ts), but run as a few platform-wide
 * queries instead of one set per workspace, so it stays fast as the customer count grows.
 * Reads only; no secret column is selected. Each list is capped, and the result says when a cap was hit.
 */

type Db = { from: (table: string) => any };

export type AttentionKind =
  | 'inbox_reconnect'
  | 'inbox_error'
  | 'inbox_bounces'
  | 'campaign_no_inbox'
  | 'leads_overdue'
  | 'webhook_failing'
  | 'verification_stuck'
  | 'lead_search_stuck'
  | 'replies_waiting'
  | 'credits_empty';

export interface AttentionIssue {
  kind: AttentionKind;
  severity: 'critical' | 'warning' | 'info';
  count: number;
  label: string;
  /** set on WhatsApp items in the combined list */
  channel?: 'whatsapp';
}

export interface AttentionWorkspace {
  workspaceId: string;
  name: string;
  critical: number;
  warning: number;
  info: number;
  issues: AttentionIssue[];
}

export interface PlatformAttention {
  checkedAt: string;
  engine: { lastTickAt: string | null; stale: boolean };
  workspaces: AttentionWorkspace[];
  truncated: string[];
  checksFailed: string[];
}

const HOUR = 3600_000;
const ROW_CAP = 5000;
const FINAL_VERIFICATION = ['completed', 'resolved', 'failed', 'cancelled'];
const WEBHOOK_FAIL_STREAK = 5;
const ENGINE_STALE_MS = 15 * 60_000;

const META: Record<AttentionKind, { severity: AttentionIssue['severity']; label: (n: number) => string }> = {
  inbox_reconnect: { severity: 'critical', label: (n) => `${n} inbox${n === 1 ? '' : 'es'} to reconnect` },
  campaign_no_inbox: { severity: 'critical', label: (n) => `${n} active campaign${n === 1 ? '' : 's'} with no working inbox` },
  inbox_error: { severity: 'warning', label: (n) => `${n} inbox error${n === 1 ? '' : 's'}` },
  inbox_bounces: { severity: 'warning', label: (n) => `${n} inbox${n === 1 ? '' : 'es'} with repeated bounces` },
  leads_overdue: { severity: 'warning', label: (n) => `${n} lead${n === 1 ? '' : 's'} over an hour late` },
  webhook_failing: { severity: 'warning', label: (n) => `${n} webhook${n === 1 ? '' : 's'} failing` },
  verification_stuck: { severity: 'warning', label: (n) => `${n} email check${n === 1 ? '' : 's'} stuck` },
  lead_search_stuck: { severity: 'warning', label: (n) => `${n} Lead Discovery search${n === 1 ? '' : 'es'} stuck` },
  credits_empty: { severity: 'warning', label: () => 'Credit balance below zero' },
  replies_waiting: { severity: 'info', label: (n) => `${n} AI repl${n === 1 ? 'y' : 'ies'} waiting over a day` },
};

export async function getPlatformAttention(db: Db, opsDb: Db | null, now: Date = new Date()): Promise<PlatformAttention> {
  const nowMs = now.getTime();
  const counts = new Map<string, Map<AttentionKind, number>>();
  const truncated: string[] = [];
  const checksFailed: string[] = [];

  const bump = (ws: string | null | undefined, kind: AttentionKind, by = 1) => {
    if (!ws || by <= 0) return;
    const m = counts.get(ws) ?? new Map<AttentionKind, number>();
    m.set(kind, (m.get(kind) ?? 0) + by);
    counts.set(ws, m);
  };
  const rows = async (name: string, q: any): Promise<any[]> => {
    const { data, error } = await q;
    if (error) throw new Error(`${name}: ${error.message || 'query failed'}`);
    const list = (data ?? []) as any[];
    if (list.length >= ROW_CAP) truncated.push(name);
    return list;
  };
  const run = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      checksFailed.push((err instanceof Error ? err.message : String(err)).slice(0, 200) || name);
    }
  };

  let engine = { lastTickAt: null as string | null, stale: true };
  let accounts: any[] = [];

  await Promise.all([
    run('engine', async () => {
      if (!opsDb) return;
      const hb = await rows('engine', opsDb.from('worker_heartbeats').select('worker_name, last_seen_at').eq('worker_name', 'cron_tick').limit(1));
      const last = hb[0]?.last_seen_at ?? null;
      engine = { lastTickAt: last, stale: !last || nowMs - Date.parse(last) > ENGINE_STALE_MS };
    }),
    run('inboxes', async () => {
      accounts = await rows(
        'inboxes',
        db.from('email_accounts').select('id, workspace_id, is_active, status, connection_status, last_error, last_sync_error, consecutive_hard_bounces').limit(ROW_CAP)
      );
      for (const a of accounts) {
        if (a.connection_status === 'needs_reconnect' || a.status === 'needs_reconnect') bump(a.workspace_id, 'inbox_reconnect');
        else if (a.last_error || a.last_sync_error) bump(a.workspace_id, 'inbox_error');
        if (Number(a.consecutive_hard_bounces) >= 3) bump(a.workspace_id, 'inbox_bounces');
      }
    }),
    run('overdue', async () => {
      const late = await rows(
        'overdue',
        db.from('campaign_leads').select('workspace_id, campaign_id').eq('status', 'pending').lt('next_send_at', new Date(nowMs - HOUR).toISOString()).limit(ROW_CAP)
      );
      // Only leads in active campaigns are late; paused or draft campaigns are waiting on purpose.
      const ids = Array.from(new Set(late.map((r) => r.campaign_id).filter(Boolean)));
      if (ids.length === 0) return;
      const active = await rows('overdue', db.from('campaigns').select('id').in('id', ids).eq('status', 'active').neq('channel', 'whatsapp'));
      const activeIds = new Set(active.map((c) => c.id));
      for (const r of late) if (activeIds.has(r.campaign_id)) bump(r.workspace_id, 'leads_overdue');
    }),
    run('webhooks', async () => {
      const hooks = await rows('webhooks', db.from('webhooks').select('id, workspace_id').eq('is_active', true).limit(ROW_CAP));
      if (hooks.length === 0) return;
      const deliveries = await rows(
        'webhooks',
        db
          .from('webhook_deliveries')
          .select('webhook_id, status_code, delivered_at')
          .in('webhook_id', hooks.map((h) => h.id))
          .gte('delivered_at', new Date(nowMs - 7 * 24 * HOUR).toISOString())
          .order('delivered_at', { ascending: false })
          .limit(ROW_CAP)
      );
      const byHook = new Map<string, any[]>();
      for (const d of deliveries) {
        const list = byHook.get(d.webhook_id) ?? [];
        if (list.length < WEBHOOK_FAIL_STREAK) list.push(d);
        byHook.set(d.webhook_id, list);
      }
      for (const h of hooks) {
        const recent = byHook.get(h.id) ?? [];
        const ok = (d: any) => Number(d.status_code) >= 200 && Number(d.status_code) < 300;
        if (recent.length >= WEBHOOK_FAIL_STREAK && !recent.some(ok)) bump(h.workspace_id, 'webhook_failing');
      }
    }),
    run('jobs', async () => {
      const [v, l] = await Promise.all([
        rows('jobs', db.from('verification_jobs').select('workspace_id, status').lt('created_at', new Date(nowMs - 6 * HOUR).toISOString()).limit(ROW_CAP)),
        rows('jobs', db.from('lead_gen_jobs').select('workspace_id').eq('status', 'running').lt('created_at', new Date(nowMs - HOUR).toISOString()).limit(ROW_CAP)),
      ]);
      for (const j of v) if (!FINAL_VERIFICATION.includes(String(j.status))) bump(j.workspace_id, 'verification_stuck');
      for (const j of l) bump(j.workspace_id, 'lead_search_stuck');
    }),
    run('replies', async () => {
      const d = await rows(
        'replies',
        db.from('ai_reply_drafts').select('workspace_id').eq('status', 'pending').lt('created_at', new Date(nowMs - 24 * HOUR).toISOString()).limit(ROW_CAP)
      );
      for (const r of d) bump(r.workspace_id, 'replies_waiting');
    }),
    run('credits', async () => {
      const p = await rows('credits', db.from('workspace_billing_profiles').select('workspace_id, credit_balance_paise').lte('credit_balance_paise', 0).limit(ROW_CAP));
      // Zero is normal for a workspace that never bought credits; only count ones that are actually using the product.
      for (const r of p) if (Number(r.credit_balance_paise) < 0) bump(r.workspace_id, 'credits_empty');
    }),
  ]);

  // Active campaigns with no working inbox (needs the inbox list from above).
  await run('campaigns', async () => {
    const campaigns = await rows('campaigns', db.from('campaigns').select('id, workspace_id').eq('status', 'active').neq('channel', 'whatsapp').limit(ROW_CAP));
    if (campaigns.length === 0) return;
    const links = await rows('campaigns', db.from('campaign_accounts').select('campaign_id, email_account_id').in('campaign_id', campaigns.map((c) => c.id)).limit(ROW_CAP));
    const usable = new Set(
      accounts.filter((a) => a.is_active && a.connection_status !== 'needs_reconnect' && a.status !== 'needs_reconnect').map((a) => a.id)
    );
    const working = new Set(links.filter((l) => usable.has(l.email_account_id)).map((l) => l.campaign_id));
    for (const c of campaigns) if (!working.has(c.id)) bump(c.workspace_id, 'campaign_no_inbox');
  });

  const ids = Array.from(counts.keys());
  const names = new Map<string, string>();
  if (ids.length > 0) {
    await run('names', async () => {
      const ws = await rows('names', db.from('workspaces').select('id, name').in('id', ids));
      for (const w of ws) names.set(w.id, String(w.name || ''));
    });
  }

  const workspaces: AttentionWorkspace[] = ids.map((id) => {
    const issues: AttentionIssue[] = Array.from(counts.get(id)!.entries()).map(([kind, count]) => ({
      kind,
      count,
      severity: META[kind].severity,
      label: META[kind].label(count),
    }));
    const order = { critical: 0, warning: 1, info: 2 } as const;
    issues.sort((a, b) => order[a.severity] - order[b.severity] || b.count - a.count);
    return {
      workspaceId: id,
      name: names.get(id) || 'Unnamed workspace',
      critical: issues.filter((i) => i.severity === 'critical').length,
      warning: issues.filter((i) => i.severity === 'warning').length,
      info: issues.filter((i) => i.severity === 'info').length,
      issues,
    };
  });
  workspaces.sort((a, b) => b.critical - a.critical || b.warning - a.warning || b.info - a.info || a.name.localeCompare(b.name));

  return {
    checkedAt: now.toISOString(),
    engine,
    workspaces,
    truncated: Array.from(new Set(truncated)),
    checksFailed,
  };
}
