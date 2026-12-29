/**
 * ScalePods AI Per-Model Pricing, Metering & Plan Allowance Engine (PR 1)
 */

import { CREDIT_UNIT_USD, DEFAULT_CREDIT_MARKUP, getCreditMarkup, monthlyCreditsForPlan } from '@/lib/credits/pricing';

export const USD_PER_CREDIT = CREDIT_UNIT_USD;
/** Default markup; the live value comes from getCreditMarkup() (NEXT_PUBLIC_CREDIT_MARKUP). */
export const MARGIN_MULTIPLIER = DEFAULT_CREDIT_MARKUP;
export const MAX_TOOL_ITERATIONS = 6;
export const MAX_CREDITS_PER_TURN = 15.0;
export const DEFAULT_RESERVE_CREDITS = 5.0;
export const DEFAULT_FREE_CHAT_DAILY_LIMIT = 60;

export type CanonicalAiPlanTier = 'starter' | 'growth' | 'scale';

/** Monthly credits by plan slug or tier; single source is EMAIL_PLAN_LIMITS via lib/credits/pricing. */
export const PLAN_MONTHLY_ALLOWANCE: Record<string, number> = Object.fromEntries(
  ['free', 'starter', 'basic', 'basic_monthly', 'growth', 'pro', 'pro_monthly', 'scale', 'enterprise', 'enterprise_monthly'].map(
    (k) => [k, monthlyCreditsForPlan(k)]
  )
);

export function normalizeAiPlanTier(planSlugOrTier?: string | null): CanonicalAiPlanTier {
  const key = String(planSlugOrTier || 'starter').trim().toLowerCase();
  if (key === 'scale' || key === 'enterprise' || key === 'enterprise_monthly') return 'scale';
  if (key === 'growth' || key === 'pro' || key === 'pro_monthly') return 'growth';
  return 'starter';
}

export function resolveMonthlyAiAllowance(planSlugOrTier?: string | null): number {
  const key = String(planSlugOrTier || 'starter').trim().toLowerCase();
  if (key in PLAN_MONTHLY_ALLOWANCE) {
    return PLAN_MONTHLY_ALLOWANCE[key];
  }
  return PLAN_MONTHLY_ALLOWANCE[normalizeAiPlanTier(key)];
}

export interface ModelPricingEntry {
  input: number;
  cachedInput: number;
  output: number;
  reasoning?: number;
  imagePerUnitUsd: number;
  priceUnconfirmed?: boolean;
  /** Prompt size (input + cached tokens) above which every rate is multiplied by longPromptMultiplier. */
  longPromptThreshold?: number;
  longPromptMultiplier?: number;
}

export const MODEL_PRICING_USD_PER_1M: Record<string, ModelPricingEntry> = {
  // OpenAI list price, checked 16 Dec 2026: $0.10 in / $0.01 cached / $0.50 out per 1M.
  'gpt-6-luna': {
    input: 0.1,
    cachedInput: 0.01,
    output: 0.5,
    imagePerUnitUsd: 0.002,
  },
  // OpenAI list price, checked 29 Dec 2026: $1 in / $0.05 cached / $5 out per 1M; over 272K input, 2x.
  // Image tokens are inside the input tokens, so there is no extra charge per image.
  'gpt-6.1-terra': {
    input: 1,
    cachedInput: 0.05,
    output: 5,
    longPromptThreshold: 272_000,
    longPromptMultiplier: 2,
    imagePerUnitUsd: 0,
  },
  'gpt-6-sol': {
    input: 1.25,
    cachedInput: 0.3125,
    output: 7.5,
    imagePerUnitUsd: 0.004,
  },
  'gpt-5': {
    input: 1.25,
    cachedInput: 0.125,
    output: 10.0,
    imagePerUnitUsd: 0.005,
  },
  'gpt-4.1-mini': {
    input: 0.4,
    cachedInput: 0.1,
    output: 1.6,
    imagePerUnitUsd: 0.002,
  },
  'gpt-4.1': {
    input: 2.0,
    cachedInput: 0.5,
    output: 8.0,
    imagePerUnitUsd: 0.004,
  },
  'gpt-4o-mini': {
    input: 0.15,
    cachedInput: 0.075,
    output: 0.6,
    imagePerUnitUsd: 0.002,
  },
  'gpt-4o': {
    input: 2.5,
    cachedInput: 1.25,
    output: 10.0,
    imagePerUnitUsd: 0.005,
  },
  'gemini-2.5-flash': {
    input: 0.15,
    cachedInput: 0.0375,
    output: 0.6,
    reasoning: 3.5,
    imagePerUnitUsd: 0.001,
  },
  // Anthropic list price, checked 16 Dec 2026: $0.10 in / $0.01 cache read / $0.50 out per 1M for prompts
  // up to 100K tokens; a prompt over 100K pays 5x on everything (longPrompt below).
  'claude-haiku-5-5': {
    input: 0.1,
    cachedInput: 0.01,
    output: 0.5,
    longPromptThreshold: 100_000,
    longPromptMultiplier: 5,
    imagePerUnitUsd: 0.004,
  },
  // Gemini Decisions: $0.10 / 1M input, no output tokens billed (AI Studio pricing, checked Nov 2026).
  'gemini-decision-1': { input: 0.1, cachedInput: 0.1, output: 0, imagePerUnitUsd: 0.001 },
  'google/gemini-decision-1': { input: 0.1, cachedInput: 0.1, output: 0, imagePerUnitUsd: 0.001 },
  // gemini-decision-2 (Dec 2026): same price as decision-1 per release notes; not yet on Google's price page.
  'gemini-decision-2': { input: 0.1, cachedInput: 0.1, output: 0, imagePerUnitUsd: 0.001, priceUnconfirmed: true },
  'google/gemini-decision-2': { input: 0.1, cachedInput: 0.1, output: 0, imagePerUnitUsd: 0.001, priceUnconfirmed: true },
};

export const FALLBACK_MODEL_PRICING_USD_PER_1M: ModelPricingEntry = {
  input: 2.5,
  cachedInput: 0.625,
  output: 10.0,
  imagePerUnitUsd: 0.005,
};

export const DEFAULT_TOOL_WEIGHTS: Record<string, number> = {
  propose_create_campaign_from_brief: 0.25,
  propose_update_campaign_steps: 0.15,
  propose_manage_subsequences: 0.15,
  propose_update_campaign_settings: 0.1,
  propose_set_campaign_status: 0.05,
  propose_bulk_pause_accounts: 0.1,
  propose_update_account_settings: 0.1,
  propose_lead_crm_action: 0.1,
  propose_manage_reply_agent: 0.15,
  propose_move_leads_to_campaign: 0.15,
  diagnose_campaign: 0.1,
  search_leads: 0.05,
  web_search: 0.5,
};

export interface ModelUsageStep {
  model: string;
  inputTokens: number;
  cachedInputTokens?: number;
  outputTokens: number;
  reasoningTokens?: number;
}

export interface ExecutedToolWeight {
  name: string;
  count?: number;
  weight?: number;
  // Callers may accidentally pass extra debug properties; sanitizeToolSummary strips them cleanly.
  [extraKey: string]: unknown;
}

export interface SanitizedToolSummaryItem {
  name: string;
  count: number;
  weight: number;
}

export interface CalculatedTurnUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  imageCount: number;
  providerCostUsd: number;
  toolWeightSum: number;
  rawCredits: number;
  creditsCharged: number;
  wasCapped: boolean;
  toolSummary: SanitizedToolSummaryItem[];
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

const warnedUnconfirmedModels = new Set<string>();

export function getModelPricing(model: string): ModelPricingEntry {
  const clean = String(model || '').trim().toLowerCase();
  const entry = MODEL_PRICING_USD_PER_1M[clean];
  if (entry) {
    if (entry.priceUnconfirmed && !warnedUnconfirmedModels.has(clean)) {
      warnedUnconfirmedModels.add(clean);
      console.warn(
        `[pricing] PRICE_UNCONFIRMED: using conservative fallback rates for "${clean}" ($${entry.input}/1M input, $${entry.output}/1M output)`
      );
    }
    return entry;
  }
  if (clean && !warnedUnconfirmedModels.has(clean)) {
    warnedUnconfirmedModels.add(clean);
    console.warn(`[pricing] Unknown model "${clean}"; using FALLBACK_MODEL_PRICING_USD_PER_1M`);
  }
  return FALLBACK_MODEL_PRICING_USD_PER_1M;
}

export function getToolWeight(toolName: string): number {
  const clean = String(toolName || '').trim();
  return DEFAULT_TOOL_WEIGHTS[clean] ?? 0;
}

/**
 * Strips ALL non-allowlisted fields (`args`, prompts, emails, lead PII) from tool calls
 * so ledger records only contain `{ name, count, weight }`.
 */
export function sanitizeToolSummary(
  toolCalls: Array<ExecutedToolWeight | SanitizedToolSummaryItem> = []
): SanitizedToolSummaryItem[] {
  const aggregated = new Map<string, SanitizedToolSummaryItem>();

  for (const raw of toolCalls) {
    if (!raw || typeof raw.name !== 'string') continue;
    const name = raw.name.trim().slice(0, 80);
    if (!name) continue;
    const count =
      typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count > 0
        ? Math.floor(raw.count)
        : 1;
    const weight =
      typeof raw.weight === 'number' && Number.isFinite(raw.weight) && raw.weight >= 0
        ? roundTo(raw.weight, 4)
        : getToolWeight(name);

    const prev = aggregated.get(name);
    if (prev) {
      prev.count += count;
      prev.weight = Math.max(prev.weight, weight);
    } else {
      aggregated.set(name, { name, count, weight });
    }
  }

  return Array.from(aggregated.values());
}

/**
 * Pure multi-step usage & credit calculator.
 * Sums tokens across all loop iterations, applies model-specific cached/reasoning rates + margin + tool weights,
 * and caps final turn charge at MAX_CREDITS_PER_TURN.
 */
export function calculateTurnUsage(
  steps: ModelUsageStep[],
  toolCalls: Array<ExecutedToolWeight | SanitizedToolSummaryItem> = [],
  imageCount = 0
): CalculatedTurnUsage {
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let providerCostUsd = 0;

  const cleanSteps = Array.isArray(steps) ? steps : [];
  for (const step of cleanSteps) {
    const pricing = getModelPricing(step.model);
    const stepIn = Math.max(0, Math.floor(Number(step.inputTokens) || 0));
    const stepCached = Math.max(0, Math.floor(Number(step.cachedInputTokens) || 0));
    const stepOut = Math.max(0, Math.floor(Number(step.outputTokens) || 0));
    const stepReason = Math.max(0, Math.floor(Number(step.reasoningTokens) || 0));

    inputTokens += stepIn;
    cachedInputTokens += stepCached;
    outputTokens += stepOut;
    reasoningTokens += stepReason;

    const reasoningRate = pricing.reasoning ?? pricing.output;
    const longPrompt =
      pricing.longPromptThreshold !== undefined && stepIn + stepCached > pricing.longPromptThreshold;
    const tierMult = longPrompt ? pricing.longPromptMultiplier ?? 1 : 1;
    const stepCost =
      ((stepIn * pricing.input +
        stepCached * pricing.cachedInput +
        stepOut * pricing.output +
        stepReason * reasoningRate) *
        tierMult) /
      1_000_000;
    providerCostUsd += stepCost;
  }

  const safeImages = Math.max(0, Math.floor(Number(imageCount) || 0));
  if (safeImages > 0) {
    const primaryPricing = cleanSteps[0] ? getModelPricing(cleanSteps[0].model) : FALLBACK_MODEL_PRICING_USD_PER_1M;
    providerCostUsd += safeImages * primaryPricing.imagePerUnitUsd;
  }

  const toolSummary = sanitizeToolSummary(toolCalls);
  const toolWeightSum = roundTo(
    toolSummary.reduce((sum, item) => sum + item.weight * item.count, 0),
    4
  );

  const roundedProviderCost = roundTo(providerCostUsd, 6);
  const tokenCredits = (providerCostUsd * getCreditMarkup()) / USD_PER_CREDIT;
  const rawCredits = roundTo(tokenCredits + toolWeightSum, 2);
  const wasCapped = rawCredits > MAX_CREDITS_PER_TURN;
  const creditsCharged = Math.min(MAX_CREDITS_PER_TURN, rawCredits);

  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningTokens,
    imageCount: safeImages,
    providerCostUsd: roundedProviderCost,
    toolWeightSum,
    rawCredits,
    creditsCharged,
    wasCapped,
    toolSummary,
  };
}
