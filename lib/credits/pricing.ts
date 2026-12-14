/**
 * Unified Workspace Credit Pricing Schedule
 * Anchor: 1 Credit = $0.01 USD (100 Credits = $1.00 USD)
 */

export const CREDIT_UNIT_USD = 0.01;
export const CREDITS_PER_USD = 100;

export type CreditChannel = 'email' | 'ai' | 'leads' | 'voice' | 'whatsapp';

export const UNIFIED_CREDIT_RATES = {
  kb_help: 0,
  reply_triage_gemini1: 0.25,
  ai_copilot_haiku55: 1,
  ai_copilot_luna6: 3,
  reoon_verify: 0.5,
  lead_enrich_email: 5,
  lead_enrich_email_phone: 10,
  voice_call_minute: 15,
  whatsapp_template_msg: 3,
} as const;

export type UnifiedCreditFeature = keyof typeof UNIFIED_CREDIT_RATES;

export const UNIFIED_PROVIDER_COGS_USD: Record<UnifiedCreditFeature, number> = {
  kb_help: 0,
  reply_triage_gemini1: 0.0004,
  ai_copilot_haiku55: 0.002,
  ai_copilot_luna6: 0.008,
  reoon_verify: 0.00119, // $11.90 / 10,000 checks
  lead_enrich_email: 0.02,
  lead_enrich_email_phone: 0.05,
  voice_call_minute: 0.08,
  whatsapp_template_msg: 0.015,
};

export const UNIFIED_PLAN_MONTHLY_ALLOWANCES: Record<
  'free' | 'basic' | 'pro' | 'enterprise',
  number
> = {
  free: 100,
  basic: 1500,
  pro: 5000,
  enterprise: 20000,
};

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

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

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
