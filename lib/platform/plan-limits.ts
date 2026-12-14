/**
 * What each plan includes. One table for the server checks, the pricing page, Billing and the
 * developer portal. Customers pay Vapi / Twilio for minutes, so plans limit use of ScalePods.
 * -1 means unlimited.
 */
export type Tier = "free" | "basic" | "growth" | "enterprise";
export const TIERS: Tier[] = ["free", "basic", "growth", "enterprise"];

export type TierLimits = {
    name: string;
    /** "total": the allowance is for the life of the account (Free). "month": resets on the 1st. */
    period: "total" | "month";
    /** Free: campaigns in total. Paid: campaigns running at the same time. */
    campaigns: number;
    leads: number;
    calls: number;
    testCalls: number;
    callsPerLead: number;
    /** 1 = all calls on the same day */
    followUpDays: number;
    linesAtOnce: number;
    dailyCalls: number;
    agents: number;
    /** ready-made agent templates that can be used (which ones: TEMPLATE_TIER); -1 = all */
    templates: number;
    numbers: number;
    users: number;
    /** "Ask AI" prompt rewrites per month */
    aiRewrites: number;
    knowledgeSources: number;
    /** model, creativity, interruption, background sound, call transfer */
    advancedSettings: boolean;
    /** your own call-analysis stages and hot-lead e-mail alerts */
    customAnalysis: boolean;
    /** import agents from other platforms, webhooks */
    integrations: boolean;
};

export const PLAN_LIMITS: Record<Tier, TierLimits> = {
    free: { name: "Free", period: "total", campaigns: 1, leads: 100, calls: 100, testCalls: 10, callsPerLead: 1, followUpDays: 1, linesAtOnce: 1, dailyCalls: 100, agents: 1, templates: 3, numbers: 1, users: 3, aiRewrites: 0, knowledgeSources: 1, advancedSettings: false, customAnalysis: false, integrations: false },
    basic: { name: "Basic", period: "month", campaigns: 3, leads: 1000, calls: 3000, testCalls: -1, callsPerLead: 3, followUpDays: 30, linesAtOnce: 4, dailyCalls: 500, agents: 2, templates: 10, numbers: 1, users: 3, aiRewrites: 30, knowledgeSources: 10, advancedSettings: true, customAnalysis: false, integrations: false },
    growth: { name: "Growth", period: "month", campaigns: 15, leads: 5000, calls: 30000, testCalls: -1, callsPerLead: 6, followUpDays: 30, linesAtOnce: 10, dailyCalls: 2000, agents: 5, templates: -1, numbers: 5, users: 5, aiRewrites: 200, knowledgeSources: 50, advancedSettings: true, customAnalysis: true, integrations: true },
    enterprise: { name: "Enterprise", period: "month", campaigns: -1, leads: 25000, calls: 150000, testCalls: -1, callsPerLead: 10, followUpDays: 60, linesAtOnce: 30, dailyCalls: 10000, agents: 25, templates: -1, numbers: 25, users: 10, aiRewrites: 2000, knowledgeSources: -1, advancedSettings: true, customAnalysis: true, integrations: true },
};

/** Billing and developer overrides store these slugs. */
export const TIER_OF_SLUG: Record<string, Tier> = { free: "free", basic_monthly: "basic", pro_monthly: "growth", enterprise_monthly: "enterprise" };
export const SLUG_OF_TIER: Record<Tier, string> = { free: "free", basic: "basic_monthly", growth: "pro_monthly", enterprise: "enterprise_monthly" };

export const fmtLimit = (n: number) => (n < 0 ? "Unlimited" : n.toLocaleString("en-IN"));

/** Lowest plan that can use each ready-made template. A template not listed needs Growth. */
const TEMPLATE_TIER: Record<string, Tier> = {
    sdr: "free", appointment: "free", receptionist: "free",
    hinglish: "basic", re_buyer: "basic", home_services: "basic", payment_reminder: "basic", clinic_reminder: "basic", recruit_screen: "basic", nps: "basic",
};
export const templateTier = (id: string): Tier => TEMPLATE_TIER[id] ?? "growth";
export const templateAllowed = (tier: Tier, id: string) => TIERS.indexOf(tier) >= TIERS.indexOf(templateTier(id));
