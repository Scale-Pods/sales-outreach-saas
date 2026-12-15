import { db } from "@/lib/supabase/admin";
import { expandQuery } from "@/lib/voice/knowledge/query";

/**
 * search_knowledge_base tool (was the search half of the n8n "Voice Knowledge Base" workflow).
 * During a call Vapi posts the question; the tool URL carries ?ws=&agent=&t= (workspace token),
 * and voice_kb_search only searches that workspace's (and agent's) chunks.
 */

type ToolCall = { tool_call_id: string | null; query: string; ws: string | null; agent: string | null; t: string | null };

/** Vapi sends tool calls in several shapes (toolCallList / toolCalls / toolWithToolCallList). */
export function parseToolCalls(body: any, query: Record<string, string | null>): ToolCall[] {
    const msg = (body && body.message) || {};
    let calls = msg.toolCallList || msg.toolCalls || (msg.toolWithToolCallList || []).map((t: any) => t.toolCall) || [];
    if (!Array.isArray(calls)) calls = [];
    const base = { ws: query.ws || null, agent: query.agent || null, t: query.t || null };
    const out: ToolCall[] = calls.filter(Boolean).map((c: any) => {
        const fn = c.function || {};
        let args = fn.arguments || c.arguments || {};
        if (typeof args === "string") {
            try {
                args = JSON.parse(args);
            } catch {
                args = { query: args };
            }
        }
        return { tool_call_id: c.id || null, query: String(args.query || args.question || "").slice(0, 500), ...base };
    });
    return out.length ? out : [{ tool_call_id: null, query: "", ...base }];
}

const UNAVAILABLE = "The knowledge base is not available right now. Say you will check with the team and follow up.";

export async function answerToolCalls(body: any, query: Record<string, string | null>) {
    const calls = parseToolCalls(body, query);
    const results = await Promise.all(
        calls.map(async (c) => {
            const r = await db
                .rpc<{ text?: string }>("voice_kb_search", { p_workspace_id: c.ws, p_agent_id: c.agent, p_token: c.t, p_query: expandQuery(c.query), p_limit: 4 })
                .catch(() => null);
            return { toolCallId: c.tool_call_id || "unknown", result: r?.text || UNAVAILABLE };
        }),
    );
    return { results };
}
