/** Plan + usage of one workspace, as Billing and the developer portal show it (server only). */
import { agentCount, aiRewritesUsed, callsUsed, campaignCount, inboundCallsUsed, knowledgeCount, leadsUsed, periodOf, planFor, testCallsUsed } from "./plan";

export async function planSummary(workspaceId: string) {
    // the period is read alongside the plan: the monthly counts below need it (kept for a few minutes)
    const [p, period] = await Promise.all([planFor(workspaceId), periodOf(workspaceId)]);
    const l = p.limits;
    const kinds = ["website", "faq", "file", "text"] as const;
    const [campaigns, leads, calls, inboundCalls, testCalls, agents, knowledge, aiRewrites, byKind] = await Promise.all([
        campaignCount(workspaceId, l.period === "month"),
        leadsUsed(workspaceId, l),
        callsUsed(workspaceId, l),
        inboundCallsUsed(workspaceId, l),
        testCallsUsed(workspaceId, l),
        agentCount(workspaceId).catch(() => 0),
        knowledgeCount(workspaceId).catch(() => 0),
        aiRewritesUsed(workspaceId),
        Promise.all(kinds.map(async (k) => [k, await knowledgeCount(workspaceId, k).catch(() => 0)] as const)),
    ]);
    const knowledgeByKind = Object.fromEntries(byKind) as Record<(typeof kinds)[number], number>;
    return { ...p, period: { start: period.start.toISOString(), resetsAt: period.next.toISOString() }, usage: { campaigns, leads, calls, inboundCalls, testCalls, agents, knowledge, knowledgeByKind, aiRewrites } };
}

export type PlanSummary = Awaited<ReturnType<typeof planSummary>>;
