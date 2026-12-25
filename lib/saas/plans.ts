export type PlanId = "basic" | "growth" | "enterprise";
export type Cycle = "monthly" | "yearly";

export type Plan = {
    id: PlanId;
    name: string;
    tagline: string;
    /** Monthly price in INR (paise are added server-side). */
    monthly: number;
    /** Effective monthly price when billed yearly. */
    yearlyMonthly: number;
    usd: { monthly: number; yearlyMonthly: number };
    featured?: boolean;
    /** Voice limits live in lib/platform/plan-limits.ts. */
    limits: { emails: number; whatsapp: number; aiReplies: number; seats: number; mailboxes: number };
    features: string[];
};

/**
 * Testing only: NEXT_PUBLIC_TEST_PRICES=on makes the paid plans cost ₹1, ₹2 and ₹3 a month, both on screen
 * and at checkout (checkout then uses the RAZORPAY_TEST_PLAN_* ids). Remove it and redeploy to go back.
 */
export const TEST_PRICES = process.env.NEXT_PUBLIC_TEST_PRICES === "on";

const REAL_PLANS: Plan[] = [
    {
        id: "basic",
        name: "Basic",
        tagline: "For founders and small teams starting AI outreach.",
        monthly: 2499,
        yearlyMonthly: 1999,
        usd: { monthly: 29, yearlyMonthly: 23 },
        limits: { emails: 5000, whatsapp: 1000, aiReplies: 1000, seats: 5, mailboxes: 3 },
        features: [
            "Email + AI voice in one workspace (WhatsApp soon)",
            "3 sending mailboxes",
            "6 voice agents (outbound + incoming for each campaign)",
            "All 20 voice templates, or build from scratch",
            "Ask AI writes scripts and sets up call analysis",
            "1,200 outgoing + 1,200 incoming AI calls a month",
            "AI reply triggers & knowledge base",
            "AI Unibox reply triage",
            "Email support",
        ],
    },
    {
        id: "growth",
        name: "Growth",
        tagline: "For sales teams scaling multi-channel pipelines.",
        monthly: 7999,
        yearlyMonthly: 6399,
        usd: { monthly: 99, yearlyMonthly: 79 },
        featured: true,
        limits: { emails: 25000, whatsapp: 10000, aiReplies: 10000, seats: 8, mailboxes: 15 },
        features: [
            "Everything in Basic",
            "15 mailboxes with gradual sending ramp-up",
            "30 voice agents",
            "30,000 outgoing + 30,000 incoming AI calls a month",
            "Built-in sales CRM, AI reply copilot, webhooks & API",
            "Priority support",
        ],
    },
    {
        id: "enterprise",
        name: "Enterprise",
        tagline: "For high-volume teams that need control and scale.",
        monthly: 24999,
        yearlyMonthly: 19999,
        usd: { monthly: 299, yearlyMonthly: 239 },
        limits: { emails: 150000, whatsapp: 75000, aiReplies: 75000, seats: 10, mailboxes: 100 },
        features: [
            "Everything in Growth",
            "Unlimited workspaces",
            "Custom voice cloning",
            "Dedicated IP & SIP trunking",
            "SSO, audit logs & roles",
            "99.9% uptime SLA",
            "Dedicated success manager",
        ],
    },
];

const TEST_AMOUNT: Record<PlanId, number> = { basic: 1, growth: 2, enterprise: 3 };

export const PLANS: Plan[] = TEST_PRICES
    ? REAL_PLANS.map((p) => ({ ...p, monthly: TEST_AMOUNT[p.id], yearlyMonthly: TEST_AMOUNT[p.id] }))
    : REAL_PLANS;

export const getPlan = (id: PlanId) => PLANS.find((p) => p.id === id)!;

export function planPrice(plan: Plan, cycle: Cycle) {
    return cycle === "monthly" ? plan.monthly : plan.yearlyMonthly * 12;
}

export const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
