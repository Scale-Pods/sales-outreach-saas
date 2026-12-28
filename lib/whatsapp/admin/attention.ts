/**
 * "Needs attention" for WhatsApp across every workspace, for the developer portal.
 * The same checks as ./diagnose.ts, run as a few platform-wide queries. Reads only, no token columns.
 */
import type { AttentionIssue, AttentionWorkspace, PlatformAttention } from '@/lib/email/admin/attention';
import { ratingOf } from '@/lib/whatsapp/protection';
import { BROKEN_NUMBER_STATUSES } from './diagnose';

type Db = { from: (table: string) => any };

const HOUR = 3600_000;
const ROW_CAP = 5000;
const ENGINE_STALE_MS = 15 * 60_000;

type Kind = 'number_reconnect' | 'campaign_no_number' | 'number_error' | 'number_quality' | 'leads_overdue' | 'leads_failed' | 'replies_waiting';

const META: Record<Kind, { severity: AttentionIssue['severity']; label: (n: number) => string }> = {
  number_reconnect: { severity: 'critical', label: (n) => `${n} number${n === 1 ? '' : 's'} to reconnect` },
  campaign_no_number: { severity: 'critical', label: (n) => `${n} active campaign${n === 1 ? '' : 's'} with no connected number` },
  number_error: { severity: 'warning', label: (n) => `${n} number error${n === 1 ? '' : 's'}` },
  number_quality: { severity: 'warning', label: (n) => `${n} number${n === 1 ? '' : 's'} rated low quality` },
  leads_overdue: { severity: 'warning', label: (n) => `${n} lead${n === 1 ? '' : 's'} over an hour late` },
  leads_failed: { severity: 'warning', label: (n) => `${n} lead${n === 1 ? '' : 's'} failed today` },
  replies_waiting: { severity: 'info', label: (n) => `${n} AI repl${n === 1 ? 'y' : 'ies'} waiting over a day` },
};

export async function getWhatsAppAttention(db: Db, opsDb: Db | null, now: Date = new Date()): Promise<PlatformAttention> {
  const nowMs = now.getTime();
  const iso = (msAgo: number) => new Date(nowMs - msAgo).toISOString();
  const counts = new Map<string, Map<Kind, number>>();
  const truncated: string[] = [];
  const checksFailed: string[] = [];

  const bump = (ws: string | null | undefined, kind: Kind) => {
    if (!ws) return;
    const m = counts.get(ws) ?? new Map<Kind, number>();
    m.set(kind, (m.get(kind) ?? 0) + 1);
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
  let numbers: any[] = [];
  let campaigns: any[] = [];

  await Promise.all([
    run('engine', async () => {
      if (!opsDb) return;
      const hb = await rows('engine', opsDb.from('worker_heartbeats').select('worker_name, last_seen_at').eq('worker_name', 'cron_tick').limit(1));
      const last = hb[0]?.last_seen_at ?? null;
      engine = { lastTickAt: last, stale: !last || nowMs - Date.parse(last) > ENGINE_STALE_MS };
    }),
    run('numbers', async () => {
      numbers = await rows('numbers', db.from('whatsapp_connections').select('id, workspace_id, status, quality_rating, last_error').limit(ROW_CAP));
      for (const n of numbers) {
        if (BROKEN_NUMBER_STATUSES.includes(String(n.status))) bump(n.workspace_id, 'number_reconnect');
        else if (n.status === 'active') {
          if (n.last_error) bump(n.workspace_id, 'number_error');
          if (ratingOf(n.quality_rating) === 'low') bump(n.workspace_id, 'number_quality');
        }
      }
    }),
    run('campaigns', async () => {
      campaigns = await rows('campaigns', db.from('campaigns').select('id, workspace_id, status, whatsapp_connection_id').eq('channel', 'whatsapp').limit(ROW_CAP));
    }),
    run('replies', async () => {
      const d = await rows('replies', db.from('whatsapp_ai_drafts').select('workspace_id').eq('status', 'pending').lt('created_at', iso(24 * HOUR)).limit(ROW_CAP));
      for (const r of d) bump(r.workspace_id, 'replies_waiting');
    }),
  ]);

  const active = campaigns.filter((c) => c.status === 'active');
  for (const c of active) {
    const ok = numbers.some((n) => n.workspace_id === c.workspace_id && n.status === 'active' && (!c.whatsapp_connection_id || n.id === c.whatsapp_connection_id));
    if (!ok) bump(c.workspace_id, 'campaign_no_number');
  }
  if (active.length) {
    await run('overdue', async () => {
      const late = await rows(
        'overdue',
        db.from('campaign_leads').select('workspace_id').in('campaign_id', active.map((c) => c.id)).in('status', ['pending', 'sent']).lt('next_send_at', iso(HOUR)).limit(ROW_CAP)
      );
      for (const r of late) bump(r.workspace_id, 'leads_overdue');
    });
  }
  if (campaigns.length) {
    await run('failed', async () => {
      const failed = await rows(
        'failed',
        db.from('campaign_leads').select('workspace_id').in('campaign_id', campaigns.map((c) => c.id)).eq('status', 'failed').gte('updated_at', iso(24 * HOUR)).limit(ROW_CAP)
      );
      for (const r of failed) bump(r.workspace_id, 'leads_failed');
    });
  }

  const ids = Array.from(counts.keys());
  const names = new Map<string, string>();
  if (ids.length > 0) {
    await run('names', async () => {
      const ws = await rows('names', db.from('workspaces').select('id, name').in('id', ids));
      for (const w of ws) names.set(w.id, String(w.name || ''));
    });
  }

  const order = { critical: 0, warning: 1, info: 2 } as const;
  const workspaces: AttentionWorkspace[] = ids.map((id) => {
    const issues = Array.from(counts.get(id)!.entries())
      .map(([kind, count]) => ({ kind: kind as string, count, severity: META[kind].severity, label: META[kind].label(count) }) as unknown as AttentionIssue)
      .sort((a, b) => order[a.severity] - order[b.severity] || b.count - a.count);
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

  return { checkedAt: now.toISOString(), engine, workspaces, truncated: Array.from(new Set(truncated)), checksFailed };
}
