/**
 * Monthly AI spend cap per workspace for email features that run on ScalePods' own model keys.
 *
 * Set AI_WORKSPACE_MONTHLY_BUDGET_USD (e.g. "25") to turn it on; unset or 0 means no cap.
 * Spend is read from public.ai_usage_log (platform-key calls only, this calendar month, UTC)
 * and cached for a minute per workspace, so the check adds no query to most calls.
 * When a workspace is over its cap, model calls get a 429 without reaching the provider;
 * every caller already treats a failed call as "no AI result" and falls back (rules, no draft).
 * Calls made with the workspace's own key are never capped.
 */
import { createAdminClient } from './supabase/admin';
import { fetchAllRows } from './chunked-supabase';
import { llmFetch, type LlmMeta } from '@/lib/platform/llm-usage';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_MS = 60_000;
const spendCache = new Map<string, { at: number; spent: number }>();
const inFlight = new Map<string, Promise<number | null>>();

/**
 * Rows whose model has no list price (cost_usd null) are estimated from their tokens at a
 * deliberately high rate, so unpriced models (e.g. Gemini decision models) still count.
 * A row with no tokens at all (e.g. a transcription) counts as a small flat amount.
 */
const FALLBACK_USD_PER_M_INPUT = 1;
const FALLBACK_USD_PER_M_OUTPUT = 4;
const FALLBACK_USD_PER_UNMETERED_CALL = 0.01;

type UsageRow = {
  cost_usd: number | string | null;
  input_tokens?: number | null;
  cached_input_tokens?: number | null;
  output_tokens?: number | null;
};

export function rowSpendUsd(r: UsageRow): number {
  const cost = r.cost_usd === null || r.cost_usd === undefined ? NaN : Number(r.cost_usd);
  if (Number.isFinite(cost)) return cost;
  const input = Number(r.input_tokens || 0) + Number(r.cached_input_tokens || 0);
  const output = Number(r.output_tokens || 0);
  if (input + output === 0) return FALLBACK_USD_PER_UNMETERED_CALL;
  return (input * FALLBACK_USD_PER_M_INPUT + output * FALLBACK_USD_PER_M_OUTPUT) / 1_000_000;
}

export function getWorkspaceAiBudgetUsd(): number | null {
  const raw = Number(process.env.AI_WORKSPACE_MONTHLY_BUDGET_USD);
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

function monthStartIso(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

/** Month-to-date platform-key AI spend for one workspace, in USD. Null when it can't be read. */
export async function getWorkspaceAiSpendThisMonth(workspaceId: string, now = new Date()): Promise<number | null> {
  const hit = spendCache.get(workspaceId);
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.spent;
  // Calls made at the same moment share one read instead of each scanning the log.
  const pending = inFlight.get(workspaceId);
  if (pending) return pending;
  const p = readSpend(workspaceId, now).finally(() => inFlight.delete(workspaceId));
  inFlight.set(workspaceId, p);
  return p;
}

async function readSpend(workspaceId: string, now: Date): Promise<number | null> {
  const admin = createAdminClient();
  const since = monthStartIso(now);
  const { rows, error } = await fetchAllRows<UsageRow>(
    () =>
      admin
        .from('ai_usage_log')
        .select('id, cost_usd, input_tokens, cached_input_tokens, output_tokens')
        .eq('workspace_id', workspaceId)
        .eq('key_owner', 'platform')
        .gte('created_at', since),
    { maxRows: 200_000 }
  );
  if (error) return null;
  const spent = rows.reduce((sum, r) => sum + rowSpendUsd(r), 0);
  spendCache.set(workspaceId, { at: now.getTime(), spent });
  return spent;
}

export async function isWorkspaceOverAiBudget(workspaceId: string | null | undefined): Promise<boolean> {
  const cap = getWorkspaceAiBudgetUsd();
  if (cap === null || !workspaceId || !UUID.test(workspaceId)) return false;
  try {
    const spent = await getWorkspaceAiSpendThisMonth(workspaceId);
    // fail open: a read problem must not switch off a customer's AI features
    return spent !== null && spent >= cap;
  } catch {
    return false;
  }
}

export function aiBudgetReachedResponse(): Response {
  return new Response(
    JSON.stringify({ error: { code: 'ai_budget_reached', message: 'This workspace has used its AI budget for this month.' } }),
    { status: 429, headers: { 'content-type': 'application/json' } }
  );
}

/** llmFetch for email features: same as llmFetch, plus the workspace's monthly AI cap. */
export function emailLlmFetch(meta: LlmMeta) {
  const inner = llmFetch(meta);
  return async (url: string, init?: RequestInit): Promise<Response> => {
    if (meta.keyOwner !== 'workspace' && (await isWorkspaceOverAiBudget(meta.workspaceId))) {
      console.warn(`[ai-budget] skipped ${meta.feature}: workspace over its monthly AI budget`);
      return aiBudgetReachedResponse();
    }
    return inner(url, init);
  };
}

/** Test hook. */
export function __resetAiBudgetCache() {
  spendCache.clear();
  inFlight.clear();
}
