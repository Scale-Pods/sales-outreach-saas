/**
 * Charges the workspace's central credit pool (public.workspace_ai_credits) for work that runs
 * in the background: reply sorting, reply agent drafts, lead generation, other email AI calls.
 * The sidebar copilot keeps its own reserve/settle flow (lib/ai/core/router.ts) on the same pool.
 *
 * Credits = provider cost x markup x 100 per dollar (lib/credits/pricing.ts).
 * Fail-open on infrastructure problems: if the credit function is missing (migration 056 not
 * applied yet) or the database can't be reached, the work goes ahead uncharged and a warning is
 * logged, so a deploy ahead of the migration never switches off customers' AI features.
 */
import crypto from 'node:crypto';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getModelPricing } from '@/lib/ai/core/pricing';
import { creditsForProviderCost, monthlyCreditsForPlan } from './pricing';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AVAIL_CACHE_MS = 30_000;
const availCache = new Map<string, { at: number; available: number }>();
let warnedMissing = false;

type Admin = ReturnType<typeof createAdminClient>;

export interface ChargeParams {
  workspaceId: string;
  feature: string;
  credits: number;
  idempotencyKey?: string;
  providerCostUsd?: number;
  model?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  userId?: string | null;
  /** For work that already ran: take what is left instead of refusing. */
  allowPartial?: boolean;
}

export interface ChargeResult {
  ok: boolean;
  insufficient: boolean;
  charged: number;
  available: number | null;
  /** True when the charge could not be made for an infrastructure reason (work allowed). */
  skipped?: boolean;
}

function isMissingOrInfra(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === 'PGRST202' || code === '42883' || code === '42P01' ||
    /could not find the function|does not exist|fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(msg)
  );
}

export async function chargeWorkspaceCredits(p: ChargeParams, admin?: Admin): Promise<ChargeResult> {
  if (!p.workspaceId || !UUID.test(p.workspaceId)) return { ok: true, insufficient: false, charged: 0, available: null, skipped: true };
  const credits = Math.max(0, Math.round((Number(p.credits) || 0) * 100) / 100);
  try {
    const client = admin || createAdminClient();
    const { data, error } = await client.rpc('charge_ai_credits', {
      p_workspace_id: p.workspaceId,
      p_idempotency_key: p.idempotencyKey || `${p.feature}:${crypto.randomUUID()}`,
      p_credits: credits,
      p_feature: p.feature,
      p_provider_cost_usd: Math.max(0, Number(p.providerCostUsd) || 0),
      p_model: p.model || null,
      p_input_tokens: Math.max(0, Math.round(Number(p.inputTokens) || 0)),
      p_output_tokens: Math.max(0, Math.round(Number(p.outputTokens) || 0)),
      p_user_id: p.userId && UUID.test(p.userId) ? p.userId : null,
      p_allow_partial: !!p.allowPartial,
    });
    if (error) {
      if (isMissingOrInfra(error)) {
        if (!warnedMissing) {
          warnedMissing = true;
          console.warn('[credits] charge_ai_credits unavailable, work not charged:', String(error.message).slice(0, 160));
        }
        return { ok: true, insufficient: false, charged: 0, available: null, skipped: true };
      }
      console.warn('[credits] charge failed:', String(error.message).slice(0, 160));
      return { ok: true, insufficient: false, charged: 0, available: null, skipped: true };
    }
    const row = (Array.isArray(data) ? data[0] : data) || {};
    const available = row.available === undefined ? null : Number(row.available);
    if (available !== null) availCache.set(p.workspaceId, { at: Date.now(), available });
    if (row.ok === false && row.code === 'INSUFFICIENT_CREDITS') {
      return { ok: false, insufficient: true, charged: 0, available };
    }
    return { ok: true, insufficient: false, charged: Number(row.charged || 0), available };
  } catch (e: any) {
    console.warn('[credits] charge error, work not charged:', String(e?.message || e).slice(0, 160));
    return { ok: true, insufficient: false, charged: 0, available: null, skipped: true };
  }
}

/**
 * Credits left (balance minus open reservations), cached for 30 seconds. Null when unknown;
 * callers treat null as "go ahead" (fail-open).
 */
export async function getAvailableCredits(workspaceId: string, admin?: Admin): Promise<number | null> {
  if (!workspaceId || !UUID.test(workspaceId)) return null;
  const hit = availCache.get(workspaceId);
  if (hit && Date.now() - hit.at < AVAIL_CACHE_MS) return hit.available;
  try {
    const client = admin || createAdminClient();
    const { data, error } = await client
      .from('workspace_ai_credits')
      .select('balance, reserved')
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (error) return null;
    // No row yet: the workspace has never used credits and will get its plan allowance on first use.
    if (!data) return null;
    const available = Math.max(0, Number(data.balance || 0) - Number(data.reserved || 0));
    availCache.set(workspaceId, { at: Date.now(), available });
    return available;
  } catch {
    return null;
  }
}

/** True when the workspace is known to have no credits left. Unknown -> false (fail-open). */
export async function isOutOfCredits(workspaceId: string | null | undefined, minimum = 0.01): Promise<boolean> {
  if (!workspaceId) return false;
  const available = await getAvailableCredits(workspaceId);
  return available !== null && available < minimum;
}

/** Credits for one model call from its token counts (provider list price x markup). */
export function creditsForModelCall(model: string, input: number, cached: number, output: number): { credits: number; costUsd: number } {
  const pr = getModelPricing(model);
  const prompt = Math.max(0, input) + Math.max(0, cached);
  const mult = pr.longPromptThreshold !== undefined && prompt > pr.longPromptThreshold ? pr.longPromptMultiplier ?? 1 : 1;
  const costUsd = ((Math.max(0, input) * pr.input + Math.max(0, cached) * pr.cachedInput + Math.max(0, output) * pr.output) * mult) / 1_000_000;
  return { credits: creditsForProviderCost(costUsd), costUsd };
}

/** Test hook. */
export function __resetCreditCache() {
  availCache.clear();
  warnedMissing = false;
}

/**
 * Sets the workspace's monthly credit allowance from its plan (set_workspace_ai_allowance, migrations 056 and 076).
 * On a plan change (an upgrade right away, a downgrade at the end of the cycle) the credits left are carried
 * over for one month and the new plan's full monthly credits are added, once per plan and billing cycle.
 * The billing cycle is the subscription's current period start, read here so callers stay the same.
 * Never throws: plan changes must not fail because of the credit pool.
 */
export async function syncWorkspaceAiCreditAllowance(workspaceId: string, planSlug: string, admin?: Admin): Promise<void> {
  if (!workspaceId || !UUID.test(workspaceId)) return;
  const allowance = monthlyCreditsForPlan(planSlug);
  try {
    const client = admin || createAdminClient();
    let cycleKey: string | null = null;
    try {
      const { data: sub } = await client
        .from('workspace_subscriptions')
        .select('current_period_start')
        .eq('workspace_id', workspaceId)
        .maybeSingle();
      cycleKey = creditCycleKey((sub as any)?.current_period_start);
    } catch {
      cycleKey = null;
    }
    const base = { p_workspace_id: workspaceId, p_allowance: allowance, p_plan_key: planSlug || 'free' };
    let { error } = await client.rpc('set_workspace_ai_allowance', { ...base, p_cycle_key: cycleKey });
    if (error && isMissingFunctionError(error)) {
      // Database without migration 076 yet: the 3-argument version from 056.
      ({ error } = await client.rpc('set_workspace_ai_allowance', base));
    }
    if (error) console.warn('[credits] allowance not synced:', String(error.message).slice(0, 160));
    availCache.delete(workspaceId);
  } catch (e: any) {
    console.warn('[credits] allowance sync error:', String(e?.message || e).slice(0, 160));
  }
}

/** Billing-cycle key for plan credits: the subscription's period start as a UTC timestamp, or null. */
export function creditCycleKey(periodStart: unknown): string | null {
  if (!periodStart) return null;
  const ms = new Date(String(periodStart)).getTime();
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 19) + 'Z';
}

function isMissingFunctionError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === 'PGRST202' || error.code === '42883') return true;
  return /could not find the function|does not exist/i.test(String(error.message || ''));
}
