import type { Tier } from "./plan-limits";

/** Email allowances per plan. Read by the billing engine (which enforces them) and the pricing tables. */
export const EMAIL_PLAN_LIMITS: Record<Tier, { inboxes: number; activeLeads: number; monthlyEmails: number; aiCredits: number; replyCopilot: boolean; crm: boolean; webhooks: boolean; prioritySupport: boolean }> = {
    free: { inboxes: 1, activeLeads: 500, monthlyEmails: 500, aiCredits: 100, replyCopilot: false, crm: false, webhooks: false, prioritySupport: false },
    basic: { inboxes: 3, activeLeads: 2500, monthlyEmails: 5000, aiCredits: 500, replyCopilot: false, crm: false, webhooks: false, prioritySupport: false },
    growth: { inboxes: 15, activeLeads: 15000, monthlyEmails: 25000, aiCredits: 2500, replyCopilot: true, crm: true, webhooks: true, prioritySupport: true },
    enterprise: { inboxes: 100, activeLeads: 100000, monthlyEmails: 150000, aiCredits: 10000, replyCopilot: true, crm: true, webhooks: true, prioritySupport: true },
};
