import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { resolveVapiKey, vapi, voiceWebhook } from "@/lib/voice/vapi/server";
import { webhookServer } from "@/lib/voice/vapi/catalog";
import { db, eq } from "@/lib/supabase/admin";
import { buildVapiAssistant } from "@/lib/voice/agents/agent";
import { loadKnowledge } from "@/lib/voice/agents/knowledge";
import { getAgent, workspaceToken } from "@/lib/voice/agents/server";
import { knowledgeSearchUrl } from "@/lib/voice/engine/config";
import { numberHasInboundAgent } from "@/lib/voice/campaigns/inbound";
import { planFor } from "@/lib/platform/plan";

type Ctx = { params: Promise<{ id: string }> };

/** knowledge written into the live prompt (about 6k tokens); the rest is found with the search tool */
const CALL_KB_CHARS = 24_000;

/**
 * Creates / updates the agent's assistant in the workspace's Vapi account from what is saved
 * in voice_agents, attaches its phone number and knowledge-base tool, and wires the
 * end-of-call report to the n8n sentiment workflow.
 */
export const POST = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const agent = await getAgent(s.workspaceId, (await ctx.params).id);
    const c = agent.config;

    const missing: string[] = [];
    if (!agent.name.trim()) missing.push("agent name");
    if (!c.personaName.trim()) missing.push("the agent's name (Basics)");
    if (!c.businessName.trim()) missing.push("your company name (Basics)");
    if (c.direction !== "inbound" && !c.firstMessage.trim()) missing.push("first message");
    if (c.direction !== "inbound" && c.systemPrompt.trim().length < 40) missing.push("a system prompt of at least 40 characters");
    if (!c.voice?.voiceId) missing.push("a voice");
    if (!agent.analysis?.sentiment_labels?.length || !agent.analysis?.lead_statuses?.length) missing.push("call analysis labels and lead statuses");
    const ws = s.workspaceId;
    const kb = await db
        .get<{ id: string }[]>(`voice_kb_sources?workspace_id=${eq(ws)}&status=eq.ready&or=(agent_id.eq.${agent.id},agent_id.is.null)&select=id&limit=1`)
        .catch(() => []);
    if (!kb.length) missing.push("at least one ready knowledge source (Prompt & knowledge)");
    if (missing.length) throw new HttpError(400, `Finish these first: ${missing.join(", ")}.`);
    // transfer to a human is on Basic and above: a Free (or downgraded) workspace deploys without it
    const allowTransfer = (await planFor(s.workspaceId)).limits.callTransfer;
    c.tools = { ...c.tools, knowledgeBase: true, ...(allowTransfer ? {} : { transfer: false }) }; // the knowledge base is required, so its search tool is always attached

    const key = await resolveVapiKey(req, s);
    const token = await workspaceToken(ws);
    const searchBase = knowledgeSearchUrl();
    const kbSearchUrl = searchBase && token ? `${searchBase}?ws=${ws}&agent=${agent.id}&t=${token}` : null;

    const knowledge = await loadKnowledge(ws, agent.id, CALL_KB_CHARS);
    const upsert = async (id: string | null, leg: "outbound" | "inbound") => {
        const body = buildVapiAssistant(agent.name, c, {
            workspaceId: ws,
            agentId: agent.id,
            ringTimeoutSeconds: agent.ring_timeout_seconds,
            kbSearchUrl,
            kbSecret: voiceWebhook.secret ?? null,
            kbReady: kb.length > 0,
            knowledge: knowledge.text,
            leg,
            webhook: webhookServer(voiceWebhook.url, voiceWebhook.secret, ws),
        });
        if (id) {
            try {
                await vapi(key, `/assistant/${id}`, { method: "PATCH", body });
                return id;
            } catch (e) {
                if (!/not found|404/i.test((e as Error).message)) throw e; // deleted in Vapi -> create it again
            }
        }
        return (await vapi<{ id: string }>(key, "/assistant", { method: "POST", body })).id;
    };

    // "both" = two assistants with their own scripts: campaigns call with the first, the number answers with the second
    let assistantId = agent.vapi_assistant_id;
    let inboundId = c.inboundAssistantId ?? null;
    try {
        assistantId = await upsert(assistantId, c.direction === "inbound" ? "inbound" : "outbound");
        if (c.direction === "both") inboundId = await upsert(inboundId, "inbound");
        // a campaign with its own incoming agent decides who answers the number
        if (agent.phone_number_id && !(await numberHasInboundAgent(ws, agent.phone_number_id))) {
            await vapi(key, `/phone-number/${agent.phone_number_id}`, { method: "PATCH", body: { assistantId: c.direction === "both" ? inboundId : assistantId } });
        }
        if (c.direction !== "both" && inboundId) {
            await vapi(key, `/assistant/${inboundId}`, { method: "DELETE" }).catch(() => undefined);
            inboundId = null;
        }
    } catch (e) {
        await db.update(`voice_agents?id=${eq(agent.id)}`, { last_error: (e as Error).message.slice(0, 500), vapi_assistant_id: assistantId, config: { ...agent.config, inboundAssistantId: inboundId } });
        throw e;
    }

    const [row] = await db.update<any[]>(`voice_agents?id=${eq(agent.id)}&workspace_id=${eq(ws)}`, {
        vapi_assistant_id: assistantId,
        config: { ...agent.config, inboundAssistantId: inboundId },
        status: "live",
        deployed_at: new Date().toISOString(),
        last_error: null,
    });

    // First deployed agent + number become the workspace defaults (used when a campaign has none).
    const settings = (await db.get<any[]>(`workspace_voice_settings?workspace_id=${eq(ws)}&select=default_assistant_id,default_phone_number_id`))[0];
    if (settings && (!settings.default_assistant_id || !settings.default_phone_number_id)) {
        await db.update(`workspace_voice_settings?workspace_id=${eq(ws)}`, {
            default_assistant_id: settings.default_assistant_id || assistantId,
            default_phone_number_id: settings.default_phone_number_id || agent.phone_number_id,
        });
    }

    return {
        agent: row,
        assistantId,
        knowledgeBase: kb.length > 0 && !!kbSearchUrl && c.tools.knowledgeBase,
        sentimentWebhook: !!voiceWebhook.url,
    };
});
