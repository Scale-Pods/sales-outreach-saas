/**
 * What each plan includes. One table for the server checks, the pricing page, Billing and the
 * developer portal. Customers pay Vapi / Twilio for minutes, so plans limit use of ScalePods.
 * -1 means unlimited.
 */
export type Tier = "free" | "basic" | "growth" | "enterprise";
export const TIERS: Tier[] = ["free", "basic", "growth", "enterprise"];

export type TierLimits = {
    name: string;
    /** "total": the allowance is for the life of the account (Free). "month": resets when the plan renews. */
    period: "total" | "month";
    /** Free: campaigns in total. Paid: campaigns running at the same time. */
    campaigns: number;
    /** same as `calls`: every lead needs at least one call */
    leads: number;
    /** the real allowance: split it between leads and tries per lead any way you like */
    calls: number;
    /** incoming calls answered by the AI: the same number as `calls`, counted separately */
    inboundCalls: number;
    testCalls: number;
    /** most calls in one lead's follow-up sequence */
    callsPerLead: number;
    /** longest follow-up sequence, in days (the last call must fall inside it) */
    followUpDays: number;
    /** most calls at once; everyone starts with 4 and buys more lines from Vapi */
    linesAtOnce: number;
    /** most calls at once on the Dialnexa setup: Dialnexa has no line limit of its own, so the plan sets the ceiling */
    dialnexaLinesAtOnce: number;
    agents: number;
    numbers: number;
    users: number;
    /** "Ask AI" uses per month (script writing and call analysis setup) */
    aiRewrites: number;
    /** "Ask AI" sets up call analysis */
    aiAnalysis: boolean;
    /** of each type: website, FAQ, document, pasted text */
    knowledgeSources: number;
    /** model, creativity, interruption, background sound */
    advancedSettings: boolean;
    /** the agent can hand a live call over to a human (Basic and above) */
    callTransfer: boolean;
    /** your own call-analysis stages and hot-lead e-mail alerts */
    customAnalysis: boolean;
    /** import agents from other platforms, webhooks */
    integrations: boolean;
};

const EVERY_PLAN = { linesAtOnce: 50, numbers: -1, advancedSettings: true, customAnalysis: true, integrations: true };

export const PLAN_LIMITS: Record<Tier, TierLimits> = {
    free: { ...EVERY_PLAN, dialnexaLinesAtOnce: 4, callsPerLead: 3, followUpDays: 7, callTransfer: false, name: "Free", period: "total", campaigns: 1, leads: 100, calls: 100, inboundCalls: 100, testCalls: 10, agents: 2, users: 3, aiRewrites: 10, aiAnalysis: false, knowledgeSources: 1 },
    basic: { ...EVERY_PLAN, dialnexaLinesAtOnce: 10, callsPerLead: 6, followUpDays: 14, callTransfer: true, name: "Basic", period: "month", campaigns: 3, leads: 1200, calls: 1200, inboundCalls: 1200, testCalls: -1, agents: 6, users: 5, aiRewrites: 30, aiAnalysis: true, knowledgeSources: 3 },
    growth: { ...EVERY_PLAN, dialnexaLinesAtOnce: 25, callsPerLead: 12, followUpDays: 30, callTransfer: true, name: "Growth", period: "month", campaigns: 15, leads: 30000, calls: 30000, inboundCalls: 30000, testCalls: -1, agents: 30, users: 8, aiRewrites: 200, aiAnalysis: true, knowledgeSources: 10 },
    enterprise: { ...EVERY_PLAN, dialnexaLinesAtOnce: 50, callsPerLead: 30, followUpDays: 60, callTransfer: true, name: "Enterprise", period: "month", campaigns: -1, leads: 150000, calls: 150000, inboundCalls: 150000, testCalls: -1, agents: -1, users: 10, aiRewrites: 2000, aiAnalysis: true, knowledgeSources: -1 },
};

/** Billing and developer overrides store these slugs. */
export const TIER_OF_SLUG: Record<string, Tier> = { free: "free", basic_monthly: "basic", pro_monthly: "growth", enterprise_monthly: "enterprise" };
export const SLUG_OF_TIER: Record<Tier, string> = { free: "free", basic: "basic_monthly", growth: "pro_monthly", enterprise: "enterprise_monthly" };

export const fmtLimit = (n: number) => (n < 0 ? "Unlimited" : n.toLocaleString("en-IN"));

/** Most calls at once for a workspace: Vapi setups follow the lines bought on Vapi (up to linesAtOnce); Dialnexa follows the plan. */
export const linesCeiling = (limits: Pick<TierLimits, "linesAtOnce" | "dialnexaLinesAtOnce">, stack: string) => (stack === "dialnexa" ? limits.dialnexaLinesAtOnce : limits.linesAtOnce);
