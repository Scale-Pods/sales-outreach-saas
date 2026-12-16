import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db } from "@/lib/supabase/admin";
import { getAgent, workspaceToken } from "@/lib/voice/agents/server";
import { expandQuery } from "@/lib/voice/knowledge/query";

/** "Test a question" in the builder — runs exactly the search the agent's tool runs during a call. */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const { agentId, q } = (await req.json().catch(() => ({}))) as { agentId?: string; q?: string };
    if (!q?.trim()) throw new HttpError(400, "Type a question");
    const agent = await getAgent(s.workspaceId, String(agentId || ""));
    const token = await workspaceToken(s.workspaceId);
    const r = await db.rpc<{ ok: boolean; hits: number; text: string; terms?: string; items?: { title: string; url: string | null; snippet: string; score: number }[] }>("voice_kb_search", {
        p_workspace_id: s.workspaceId,
        p_agent_id: agent.id,
        p_token: token,
        p_query: expandQuery(q),
        p_limit: 4,
    });
    if (r && r.ok === false) throw new HttpError(503, "The knowledge base could not be searched. Check that the agent's knowledge source finished reading.");
    return r;
});
