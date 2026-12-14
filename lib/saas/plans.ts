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

export const PLANS: Plan[] = [
    {
        id: "basic",
        name: "Basic",
        tagline: "For founders and small teams starting AI outreach.",
        monthly: 2499,
        yearlyMonthly: 1999,
        usd: { monthly: 29, yearlyMonthly: 23 },
        limits: { emails: 5000, whatsapp: 1000, aiReplies: 1000, seats: 3, mailboxes: 3 },
        features: [
            "Email + AI voice in one workspace (WhatsApp soon)",
            "3 sending mailboxes",
            "2 voice agents, 1 phone number",
            "10 ready-made voice templates, or build from scratch",
            "Ask AI writes your call scripts",
            "1,000 new leads & 3,000 AI calls a month",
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
        limits: { emails: 25000, whatsapp: 10000, aiReplies: 10000, seats: 5, mailboxes: 15 },
        features: [
            "Everything in Basic",
            "15 mailboxes with warm-up",
            "5 voice agents & numbers",
            "All 20 voice templates",
            "Ask AI sets up your call analysis",
            "5,000 new leads & 30,000 AI calls a month",
            "Import Vapi / Sarvam / DialNexa agents",
            "Voice sentiment analysis",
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

export const getPlan = (id: PlanId) => PLANS.find((p) => p.id === id)!;

export function planPrice(plan: Plan, cycle: Cycle) {
    return cycle === "monthly" ? plan.monthly : plan.yearlyMonthly * 12;
}

export const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
