import Razorpay from 'razorpay';
import { getPlan as getSaasPlan, TEST_PRICES, type Plan as SaasPlan } from '@/lib/saas/plans';
import { EMAIL_PLAN_LIMITS } from '@/lib/platform/email-plan-limits';

export type BillingPlanSlug =
  | 'free'
  | 'basic_monthly'
  | 'pro_monthly'
  | 'enterprise_monthly';

export type PaidBillingPlanSlug = Exclude<BillingPlanSlug, 'free'>;

export interface BillingPlanConfig {
  slug: BillingPlanSlug;
  name: string;
  rank: number;
  priceInr: number;
  pricePaise: number;
  priceLabel: string;
  annualPriceInr: number;
  annualPriceLabel: string;
  maxInboxes: number; // -1 = unlimited
  maxActiveLeads: number;
  maxMonthlyEmails: number;
  monthlyCredits: number;
  features: {
    aiUniboxTriage: boolean;
    aiReplyCopilot: boolean;
    salesCrm: boolean;
    webhooksApi: boolean;
    prioritySupport: boolean;
  };
  highlights: string[];
}

/**
 * ONE price list for the whole product: the paid tiers come from lib/saas/plans.ts (the same plans the
 * landing page, /pricing and the dashboard show). Slugs stay as they are because Razorpay subscriptions
 * and workspace_subscriptions rows refer to them: basic_monthly = Basic, pro_monthly = Growth,
 * enterprise_monthly = Enterprise. The amount Razorpay charges comes from the Razorpay plan ids in
 * RAZORPAY_PLAN_BASIC_MONTHLY / _PRO_MONTHLY / _ENTERPRISE_MONTHLY, so create those plans in Razorpay
 * with these same monthly amounts.
 */
const inrLabel = (n: number, per: string) => `₹${n.toLocaleString('en-IN')}/${per}`;

function paidTier(
  slug: PaidBillingPlanSlug,
  plan: SaasPlan,
  rank: number,
  extra: Pick<BillingPlanConfig, 'maxActiveLeads' | 'monthlyCredits' | 'features'>
): BillingPlanConfig {
  const annual = plan.yearlyMonthly * 12;
  return {
    slug,
    name: plan.name,
    rank,
    priceInr: plan.monthly,
    pricePaise: plan.monthly * 100,
    priceLabel: inrLabel(plan.monthly, 'mo'),
    annualPriceInr: annual,
    annualPriceLabel: inrLabel(annual, 'yr'),
    maxInboxes: plan.limits.mailboxes,
    maxActiveLeads: extra.maxActiveLeads,
    maxMonthlyEmails: plan.limits.emails,
    monthlyCredits: extra.monthlyCredits,
    features: extra.features,
    highlights: plan.features.slice(0, 4),
  };
}

function emailFeatures(tier: keyof typeof EMAIL_PLAN_LIMITS): BillingPlanConfig['features'] {
  const l = EMAIL_PLAN_LIMITS[tier];
  return { aiUniboxTriage: true, aiReplyCopilot: l.replyCopilot, salesCrm: l.crm, webhooksApi: l.webhooks, prioritySupport: l.prioritySupport };
}

function emailExtras(tier: keyof typeof EMAIL_PLAN_LIMITS) {
  const l = EMAIL_PLAN_LIMITS[tier];
  return { maxActiveLeads: l.activeLeads, monthlyCredits: l.aiCredits, features: emailFeatures(tier) };
}

export const BILLING_PLANS: Record<BillingPlanSlug, BillingPlanConfig> = {
  free: {
    slug: 'free',
    name: 'Free',
    rank: 0,
    priceInr: 0,
    pricePaise: 0,
    priceLabel: '₹0/mo',
    annualPriceInr: 0,
    annualPriceLabel: '₹0/yr',
    maxInboxes: EMAIL_PLAN_LIMITS.free.inboxes,
    maxActiveLeads: EMAIL_PLAN_LIMITS.free.activeLeads,
    maxMonthlyEmails: EMAIL_PLAN_LIMITS.free.monthlyEmails,
    monthlyCredits: EMAIL_PLAN_LIMITS.free.aiCredits,
    features: emailFeatures('free'),
    highlights: ['1 connected inbox', '500 active leads', '500 monthly emails', 'AI Unibox triage (basic)'],
  },
  basic_monthly: paidTier('basic_monthly', getSaasPlan('basic'), 1, emailExtras('basic')),
  pro_monthly: paidTier('pro_monthly', getSaasPlan('growth'), 2, emailExtras('growth')),
  enterprise_monthly: paidTier('enterprise_monthly', getSaasPlan('enterprise'), 3, emailExtras('enterprise')),
};

export const PAID_PLAN_SLUGS: PaidBillingPlanSlug[] = [
  'basic_monthly',
  'pro_monthly',
  'enterprise_monthly',
];

export function isPlanSlug(val: unknown): val is BillingPlanSlug {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(BILLING_PLANS, val);
}

export function isPaidPlanSlug(val: unknown): val is PaidBillingPlanSlug {
  return typeof val === 'string' && PAID_PLAN_SLUGS.includes(val as PaidBillingPlanSlug);
}

const REAL_PLAN_IDS = (): Record<PaidBillingPlanSlug, string | undefined> => ({
  basic_monthly: process.env.RAZORPAY_PLAN_BASIC_MONTHLY,
  pro_monthly: process.env.RAZORPAY_PLAN_PRO_MONTHLY,
  enterprise_monthly: process.env.RAZORPAY_PLAN_ENTERPRISE_MONTHLY,
});

const TEST_PLAN_IDS = (): Record<PaidBillingPlanSlug, string | undefined> => ({
  basic_monthly: process.env.RAZORPAY_TEST_PLAN_BASIC_MONTHLY,
  pro_monthly: process.env.RAZORPAY_TEST_PLAN_PRO_MONTHLY,
  enterprise_monthly: process.env.RAZORPAY_TEST_PLAN_ENTERPRISE_MONTHLY,
});

export function getRazorpayPlanId(slug: PaidBillingPlanSlug): string {
  // With test prices on there is no fallback to the real plan: it would charge the full amount.
  const planId = ((TEST_PRICES ? TEST_PLAN_IDS() : REAL_PLAN_IDS())[slug] || '').trim();
  if (!planId) {
    throw new Error(`Missing Razorpay plan ID env var for ${slug}`);
  }
  return planId;
}

export function getPlanSlugByRazorpayPlanId(razorpayPlanId: string | null | undefined): BillingPlanSlug {
  if (!razorpayPlanId) return 'free';
  const target = razorpayPlanId.trim();
  // Both sets are recognised, so a subscription keeps its tier after the test switch is flipped.
  for (const ids of [REAL_PLAN_IDS(), TEST_PLAN_IDS()]) {
    const slug = PAID_PLAN_SLUGS.find((s) => ids[s]?.trim() === target);
    if (slug) return slug;
  }
  return 'free';
}

export function getRazorpayClient(): Razorpay {
  const keyId = (process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keyId || !keySecret) {
    throw new Error('Missing RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET');
  }
  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });
}
