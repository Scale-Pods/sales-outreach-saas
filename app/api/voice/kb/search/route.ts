import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db } from "@/lib/supabase/admin";
import { getAgent, workspaceToken } from "@/lib/voice/agents/server";

/** "Test a question" in the builder — runs exactly the search the agent's tool runs during a call. */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const { agentId, q } = (await req.json().catch(() => ({}))) as { agentId?: string; q?: string };
    if (!q?.trim()) throw new HttpError(400, "Type a question");
    const agent = await getAgent(s.workspaceId, String(agentId || ""));
    const token = await workspaceToken(s.workspaceId);
    const r = await db.rpc<{ ok: boolean; hits: number; text: string }>("voice_kb_search", {
        p_workspace_id: s.workspaceId,
        p_agent_id: agent.id,
        p_token: token,
        p_query: q.slice(0, 500),
        p_limit: 4,
    });
    return r;
});
