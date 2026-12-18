/**
 * Daily deliverability checks, driven by the background tick. Every active
 * deliverability agent runs once a day (a manual "Run check now" counts).
 * A scan lock keeps this to one look every 10 minutes across servers, and a
 * per-agent lock stops two servers running the same agent at once.
 */
import { createAdminClient } from './supabase/admin';
import { runDeliverabilityCycle } from './deliverability-agent';

export const DAILY_INTERVAL_MS = 22 * 3_600_000; // a little under a day so the time of day doesn't drift later
export const SCAN_LOCK_KEY = 'deliverability-daily-scan';
export const SCAN_LOCK_TTL_SECONDS = 600;
export const AGENT_LOCK_TTL_SECONDS = 3 * 3600;
export const MAX_AGENTS_PER_SCAN = 2;

export interface DailyRunResult {
  scanned: boolean;
  due: number;
  ran: Array<{ agentId: string; workspaceId: string; score?: number; error?: string }>;
  skippedNoInboxes: number;
}

async function lock(admin: any, key: string, ttl: number): Promise<boolean> {
  const { data, error } = await admin.rpc('try_acquire_worker_lock', { p_lock_key: key, p_ttl_seconds: ttl });
  if (error) return false;
  return Boolean(data);
}

export async function runDueDeliverabilityChecks(
  admin: any = createAdminClient(),
  opts: { now?: number; deadlineMs?: number; maxAgents?: number; run?: typeof runDeliverabilityCycle } = {}
): Promise<DailyRunResult> {
  const now = opts.now ?? Date.now();
  const deadline = opts.deadlineMs ?? Date.now() + 120_000;
  const maxAgents = opts.maxAgents ?? MAX_AGENTS_PER_SCAN;
  const run = opts.run ?? runDeliverabilityCycle;
  const result: DailyRunResult = { scanned: false, due: 0, ran: [], skippedNoInboxes: 0 };

  if (!(await lock(admin, SCAN_LOCK_KEY, SCAN_LOCK_TTL_SECONDS))) return result;
  result.scanned = true;

  const { data: agents, error } = await admin
    .from('workspace_agents')
    .select('id, workspace_id, created_at')
    .eq('agent_type', 'deliverability_agent')
    .eq('status', 'active')
    .order('created_at', { ascending: true })
    .limit(500);
  if (error || !agents) return result;

  const cutoff = now - DAILY_INTERVAL_MS;
  for (const ag of agents) {
    if (result.ran.length >= maxAgents || Date.now() > deadline) break;

    const { data: last } = await admin
      .from('deliverability_cycles')
      .select('created_at')
      .eq('agent_id', ag.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (last?.created_at && Date.parse(last.created_at) > cutoff) continue;

    // Nothing to check without inboxes: skip quietly (no AI call, no empty report).
    const { count } = await admin
      .from('email_accounts')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', ag.workspace_id);
    if (!count) {
      result.skippedNoInboxes += 1;
      continue;
    }

    result.due += 1;
    if (!(await lock(admin, `deliverability-daily:${ag.id}`, AGENT_LOCK_TTL_SECONDS))) continue;
    try {
      const res = await run(ag.workspace_id, ag.id);
      result.ran.push({ agentId: ag.id, workspaceId: ag.workspace_id, score: res.cycle?.health_score });
    } catch (err: any) {
      result.ran.push({ agentId: ag.id, workspaceId: ag.workspace_id, error: err?.message || 'cycle_failed' });
    }
  }
  return result;
}
