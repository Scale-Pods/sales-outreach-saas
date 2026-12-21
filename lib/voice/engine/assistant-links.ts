import { db } from "@/lib/supabase/admin";
import { getRuntime } from "./call-events";
import { knowledgeSearchUrl, vapiEventsUrl, webhookSecret } from "./config";
import { httpJson, mapLimit } from "./shared";
import { isDialnexaAgent } from "@/lib/voice/stack";

/**
 * Moves every deployed assistant over to this app (one-time cutover from n8n, safe to repeat):
 * only the end-of-call webhook (server.url) and the search_knowledge_base tool URL are changed.
 * Nothing else on the assistant is touched, so undeployed edits in the builder stay undeployed.
 */
export async function relinkAssistants(onlyWorkspace?: string) {
    const events = vapiEventsUrl();
    const search = knowledgeSearchUrl();
    if (!events || !search) throw new Error("Set APP_PUBLIC_URL to this app's public https address first.");
    const secret = webhookSecret();

    const rows = await db.get<{ id: string; workspace_id: string; vapi_assistant_id: string; config?: { inboundAssistantId?: string | null } }[]>(
        `voice_agents?vapi_assistant_id=not.is.null${onlyWorkspace ? `&workspace_id=eq.${onlyWorkspace}` : ""}&select=id,workspace_id,vapi_assistant_id,config`,
    );
    // a "both" agent has a second assistant for incoming calls
    const agents = rows
        .flatMap((a) => (a.config?.inboundAssistantId ? [a, { ...a, vapi_assistant_id: a.config.inboundAssistantId }] : [a]))
        .filter((a) => !isDialnexaAgent(a.vapi_assistant_id));
    const keys = new Map<string, Promise<string | undefined>>();
    const keyFor = (ws: string) => {
        if (!keys.has(ws)) keys.set(ws, getRuntime(ws, null).then((r) => r?.vapi?.apiKey).catch(() => undefined));
        return keys.get(ws)!;
    };

    const results = await mapLimit(agents, 4, async (a) => {
        const key = await keyFor(a.workspace_id);
        if (!key) return { agent: a.id, ok: false, error: "no Vapi key" };
        const got = await httpJson(`https://api.vapi.ai/assistant/${a.vapi_assistant_id}`, { headers: { Authorization: `Bearer ${key}` } });
        if (!got.ok || !got.body?.id) return { agent: a.id, ok: false, error: `Vapi ${got.status}` };
        const asst = got.body;

        const patch: Record<string, unknown> = {
            server: { ...(asst.server || {}), url: `${events}?ws=${encodeURIComponent(a.workspace_id)}`, timeoutSeconds: 20, ...(secret ? { headers: { "x-scalepods-secret": secret } } : {}) },
        };
        const tools: any[] = asst.model?.tools ?? [];
        let toolsChanged = false;
        const nextTools = tools.map((t) => {
            if (t?.function?.name !== "search_knowledge_base" || !t.server?.url) return t;
            const q = String(t.server.url).split("?")[1] ?? "";
            toolsChanged = true;
            return { ...t, server: { ...t.server, url: `${search}${q ? `?${q}` : ""}`, ...(secret ? { headers: { "x-scalepods-secret": secret } } : {}) } };
        });
        if (toolsChanged) patch.model = { ...asst.model, tools: nextTools };

        const put = await httpJson(`https://api.vapi.ai/assistant/${a.vapi_assistant_id}`, { method: "PATCH", headers: { Authorization: `Bearer ${key}` }, body: patch });
        return put.ok ? { agent: a.id, ok: true, knowledgeTool: toolsChanged } : { agent: a.id, ok: false, error: `Vapi ${put.status}: ${JSON.stringify(put.body?.message ?? put.body).slice(0, 200)}` };
    });
    return { total: agents.length, updated: results.filter((r) => r.ok).length, results };
}
