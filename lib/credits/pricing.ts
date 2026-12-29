/**
 * Unified Workspace Credit Pricing Schedule
 * Anchor: 1 Credit = $0.01 USD (100 Credits = $1.00 USD)
 */

import { EMAIL_PLAN_LIMITS } from '@/lib/platform/email-plan-limits';

export const CREDIT_UNIT_USD = 0.01;
export const CREDITS_PER_USD = 100;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export type CreditChannel = 'email' | 'ai' | 'leads' | 'voice' | 'whatsapp';

/**
 * Markup applied to every provider cost before it becomes credits (one number for the whole product).
 * 3 = the customer pays three times the provider's price. Override with NEXT_PUBLIC_CREDIT_MARKUP.
 */
export const DEFAULT_CREDIT_MARKUP = 3;

export function getCreditMarkup(): number {
  // NEXT_PUBLIC_ so the browser's cost previews use the same number as the server's charges.
  const raw = Number(process.env.NEXT_PUBLIC_CREDIT_MARKUP);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_CREDIT_MARKUP;
}

/** Credits for a provider cost in USD: cost x markup x 100 credits per dollar, rounded to 0.01. */
export function creditsForProviderCost(costUsd: number, markup = getCreditMarkup()): number {
  const safe = Math.max(0, Number(costUsd) || 0);
  return round2(safe * markup * CREDITS_PER_USD);
}

/**
 * What one unit costs ScalePods at each provider, in USD. AI models are priced per token in
 * lib/ai/core/pricing.ts (MODEL_PRICING_USD_PER_1M); everything else is per unit here.
 * Lead providers: cost per lead returned with an email. Override any with
 * PROVIDER_COST_USD_<KEY> (e.g. PROVIDER_COST_USD_LEAD_HUNTER=0.034).
 */
export const PROVIDER_UNIT_COST_USD = {
  reoon_verify: 0.00119, // Reoon: $11.90 per 10,000 verifications
  lead_hunter: 0.034, // ESTIMATE: Hunter Starter $34 / ~1,000 credits; confirm with your plan
  lead_pdl: 0.03, // ESTIMATE: People Data Labs per record; confirm with your plan
  lead_apollo: 0.025, // ESTIMATE: Apollo export credit; confirm with your plan
  lead_prospeo: 0.0156, // ESTIMATE: Prospeo ~$39 / 2,500 credits; confirm with your plan
  lead_forager: 0.0667, // Forager Starter $50 / 3,750 credits, 5 per work email (forager.ai/pricing, Dec 2026); confirm with your plan
  // People search at providers with no free preview, per page of results.
  search_forager: 0.013333, // 1 Forager credit per 10 people ($50 / 3,750 credits)
  search_prospeo: 0.0156, // ESTIMATE: 1 Prospeo credit per 25 people
  voice_call_minute: 0.08,
  whatsapp_template_msg: 0.015,
} as const;

export type ProviderUnitKey = keyof typeof PROVIDER_UNIT_COST_USD;

export function getProviderUnitCostUsd(key: ProviderUnitKey): number {
  const override = Number(process.env[`PROVIDER_COST_USD_${key.toUpperCase()}`]);
  if (Number.isFinite(override) && override >= 0) return override;
  return PROVIDER_UNIT_COST_USD[key];
}

/** Credits charged for one unit of a provider-priced action. */
export function creditsPerUnit(key: ProviderUnitKey): number {
  return creditsForProviderCost(getProviderUnitCostUsd(key));
}

export type LeadProvider = 'hunter' | 'pdl' | 'apollo' | 'prospeo' | 'forager';

export function creditsPerLead(provider: LeadProvider): number {
  return creditsPerUnit(`lead_${provider}` as ProviderUnitKey);
}

/** Back-compat view used by older callers. Values are derived from provider cost x markup. */
export const UNIFIED_CREDIT_RATES = {
  get kb_help() { return 0; },
  get reoon_verify() { return creditsPerUnit('reoon_verify'); },
  get voice_call_minute() { return creditsPerUnit('voice_call_minute'); },
  get whatsapp_template_msg() { return creditsPerUnit('whatsapp_template_msg'); },
};

export const UNIFIED_PROVIDER_COGS_USD = {
  kb_help: 0,
  reoon_verify: PROVIDER_UNIT_COST_USD.reoon_verify,
  voice_call_minute: PROVIDER_UNIT_COST_USD.voice_call_minute,
  whatsapp_template_msg: PROVIDER_UNIT_COST_USD.whatsapp_template_msg,
};

/** Monthly credits per plan: the same numbers the billing page shows (EMAIL_PLAN_LIMITS.aiCredits). */
export const UNIFIED_PLAN_MONTHLY_ALLOWANCES: Record<'free' | 'basic' | 'pro' | 'enterprise', number> = {
  free: EMAIL_PLAN_LIMITS.free.aiCredits,
  basic: EMAIL_PLAN_LIMITS.basic.aiCredits,
  pro: EMAIL_PLAN_LIMITS.growth.aiCredits,
  enterprise: EMAIL_PLAN_LIMITS.enterprise.aiCredits,
};

/** Monthly credits for a billing plan slug or tier name. Unknown -> free. */
export function monthlyCreditsForPlan(planSlugOrTier?: string | null): number {
  const k = String(planSlugOrTier || 'free').toLowerCase();
  if (k.startsWith('enterprise') || k === 'scale') return UNIFIED_PLAN_MONTHLY_ALLOWANCES.enterprise;
  if (k.startsWith('pro') || k === 'growth') return UNIFIED_PLAN_MONTHLY_ALLOWANCES.pro;
  if (k.startsWith('basic') || k === 'starter') return UNIFIED_PLAN_MONTHLY_ALLOWANCES.basic;
  return UNIFIED_PLAN_MONTHLY_ALLOWANCES.free;
}

export const REOON_CACHE_WINDOW_DAYS = 30;
export const REOON_CONCLUSIVE_STATUSES = new Set([
  'safe',
  'valid',
  'invalid',
  'disposable',
  'catch_all',
  'role_account',
  'spamtrap',
]);


export function calculateReoonVerificationCredits(uncachedCount: number): {
  creditsRequired: number;
  estimatedProviderCostUsd: number;
} {
  const safeCount = Math.max(0, Math.floor(uncachedCount));
  return {
    creditsRequired: round2(safeCount * UNIFIED_CREDIT_RATES.reoon_verify),
    estimatedProviderCostUsd: Number(
      (safeCount * UNIFIED_PROVIDER_COGS_USD.reoon_verify).toFixed(6)
    ),
  };
}
