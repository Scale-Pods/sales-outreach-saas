/**
 * Monthly AI spend cap per workspace for email features that run on ScalePods' own model keys.
 *
 * Credits: every platform-key call is charged to the workspace's plan credits (lib/credits/charge.ts).
 * Optional extra guard: AI_WORKSPACE_MONTHLY_BUDGET_USD (e.g. "25") caps raw provider spend; unset or 0 means no cap.
 * Spend is read from public.ai_usage_log (platform-key calls only, this calendar month, UTC)
 * and cached for a minute per workspace, so the check adds no query to most calls.
 * When a workspace is over its cap, model calls get a 429 without reaching the provider;
 * every caller already treats a failed call as "no AI result" and falls back (rules, no draft).
 * Calls made with the workspace's own key are never capped.
 */
import { createAdminClient } from './supabase/admin';
import { fetchAllRows } from './chunked-supabase';
import crypto from 'node:crypto';
import { llmFetch, type LlmMeta } from '@/lib/platform/llm-usage';
import { chargeWorkspaceCredits, creditsForModelCall, isOutOfCredits, __resetCreditCache } from '@/lib/credits/charge';

export const SPEND_ALERT_THRESHOLDS = [80, 100] as const;
export type SpendAlertThreshold = (typeof SPEND_ALERT_THRESHOLDS)[number];

const alertedThresholds = new Map<string, Set<SpendAlertThreshold>>();

function monthKeyUtc(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Pure threshold evaluator: returns the highest newly crossed spend threshold (80 or 100)
 * that has not already fired in `alreadyAlerted`, or null when no new alert should be sent.
 */
export function evaluateSpendThreshold(
  spentUsd: number,
  capUsd: number,
  alreadyAlerted: ReadonlySet<SpendAlertThreshold>,
): SpendAlertThreshold | null {
  if (!Number.isFinite(spentUsd) || !Number.isFinite(capUsd) || capUsd <= 0 || spentUsd <= 0) {
    return null;
  }
  const pct = (spentUsd / capUsd) * 100;
  let crossed: SpendAlertThreshold | null = null;
  for (const t of SPEND_ALERT_THRESHOLDS) {
    if (pct >= t) crossed = t;
  }
  if (crossed === null || alreadyAlerted.has(crossed)) return null;
  return crossed;
}

/** Fires at most one structured spend alert per workspace per threshold per UTC month (non-blocking). */
async function maybeRecordSpendAlert(
  workspaceId: string,
  spentUsd: number,
  capUsd: number,
  now = new Date(),
): Promise<void> {
  const key = `${workspaceId}:${monthKeyUtc(now)}`;
  let seen = alertedThresholds.get(key);
  if (!seen) {
    seen = new Set<SpendAlertThreshold>();
    alertedThresholds.set(key, seen);
  }
  const crossed = evaluateSpendThreshold(spentUsd, capUsd, seen);
  if (crossed === null) return;
  // Mark every threshold <= crossed so an 80% alert never fires retroactively after 100%.
  for (const t of SPEND_ALERT_THRESHOLDS) {
    if (t <= crossed) seen.add(t);
  }
  const percent = Math.round((spentUsd / capUsd) * 100);
  try {
    await createAdminClient()
      .schema('ops')
      .from('error_events')
      .insert({
        workspace_id: workspaceId,
        user_id: null,
        source: 'api',
        route: 'ai_budget',
        status_code: crossed >= 100 ? 429 : null,
        error_code: `spend_alert_${crossed}`,
        message: `Workspace AI spend reached ${percent}% ($${spentUsd.toFixed(2)} / $${capUsd.toFixed(2)}) for ${monthKeyUtc(now)}.`,
        correlation_id: null,
        metadata: {
          channel: 'shared_ai',
          month: monthKeyUtc(now),
          threshold_percent: crossed,
          spent_usd: Number(spentUsd.toFixed(4)),
          cap_usd: Number(capUsd.toFixed(2)),
          percent,
        },
      });
  } catch {
    // Telemetry must never break customer AI calls
  }
}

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
  // One SQL sum when migration 060 is applied; otherwise add the rows up here as before.
  try {
    const { data, error } = await admin.rpc('ai_workspace_spend_usd', { p_workspace_id: workspaceId, p_since: since });
    const total = Number(Array.isArray(data) ? data[0] : data);
    if (!error && data !== null && data !== undefined && Number.isFinite(total)) {
      spendCache.set(workspaceId, { at: now.getTime(), spent: total });
      return total;
    }
  } catch {
    // fall through to the row scan
  }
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
    if (spent === null) return false;
    await maybeRecordSpendAlert(workspaceId, spent, cap);
    return spent >= cap;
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

export function aiCreditsExhaustedResponse(): Response {
  return new Response(
    JSON.stringify({ error: { code: 'ai_credits_exhausted', message: 'This workspace has no credits left this month.' } }),
    { status: 429, headers: { 'content-type': 'application/json' } }
  );
}

/**
 * llmFetch for email features. On ScalePods' own model keys it:
 *  - refuses the call when the workspace has no credits left (or is over the optional USD cap),
 *  - charges the workspace's credits for the tokens the reply reports (provider price x markup).
 * Calls made with the workspace's own key are never charged or capped.
 */
export function emailLlmFetch(meta: LlmMeta) {
  const platform = meta.keyOwner !== 'workspace';
  const wsId = meta.workspaceId || null;
  const callKey = meta.callId || crypto.randomUUID();
  let charged = 0;
  const inner = llmFetch({
    ...meta,
    onUsage: platform && wsId
      ? async (u) => {
          const { credits, costUsd } = creditsForModelCall(u.model, u.input, u.cached, u.output);
          if (credits <= 0) return;
          await chargeWorkspaceCredits({
            workspaceId: wsId,
            feature: meta.feature,
            credits,
            providerCostUsd: costUsd,
            model: u.model,
            inputTokens: u.input + u.cached,
            outputTokens: u.output,
            idempotencyKey: `llm:${meta.feature}:${callKey}:${charged++}`,
            allowPartial: true,
          });
          await meta.onUsage?.(u);
        }
      : meta.onUsage,
  });
  return async (url: string, init?: RequestInit): Promise<Response> => {
    if (platform && wsId) {
      if (await isOutOfCredits(wsId)) {
        console.warn(`[credits] skipped ${meta.feature}: workspace has no credits left`);
        return aiCreditsExhaustedResponse();
      }
      if (await isWorkspaceOverAiBudget(wsId)) {
        console.warn(`[ai-budget] skipped ${meta.feature}: workspace over its monthly AI budget`);
        return aiBudgetReachedResponse();
      }
    }
    return inner(url, init);
  };
}

/** Test hook. */
export function __resetAiBudgetCache() {
  spendCache.clear();
  inFlight.clear();
  __resetCreditCache();
}
