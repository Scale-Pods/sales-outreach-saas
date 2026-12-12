/** Plan + usage of one workspace, as Billing and the developer portal show it (server only). */
import { agentCount, aiRewritesUsed, callsUsed, campaignCount, knowledgeCount, leadsUsed, planFor, testCallsUsed } from "./plan";

export async function planSummary(workspaceId: string) {
    const p = await planFor(workspaceId);
    const l = p.limits;
    const [campaigns, leads, calls, testCalls, agents, knowledge, aiRewrites] = await Promise.all([
        campaignCount(workspaceId, l.period === "month"),
        leadsUsed(workspaceId, l),
        callsUsed(workspaceId, l),
        testCallsUsed(workspaceId, l),
        agentCount(workspaceId).catch(() => 0),
        knowledgeCount(workspaceId).catch(() => 0),
        aiRewritesUsed(workspaceId),
    ]);
    return { ...p, usage: { campaigns, leads, calls, testCalls, agents, knowledge, aiRewrites } };
}

export type PlanSummary = Awaited<ReturnType<typeof planSummary>>;
