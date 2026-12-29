import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { resolveVapiKey, vapi, voiceWebhook } from "@/lib/voice/vapi/server";
import { webhookServer } from "@/lib/voice/vapi/catalog";
import { db, eq } from "@/lib/supabase/admin";
import { buildVapiAssistant } from "@/lib/voice/agents/agent";
import { loadKnowledge } from "@/lib/voice/agents/knowledge";
import { getAgent, workspaceToken } from "@/lib/voice/agents/server";
import { knowledgeSearchUrl, publicAppUrl } from "@/lib/voice/engine/config";
import { numberHasInboundAgent, syncDialnexaInbound } from "@/lib/voice/campaigns/inbound";
import { deleteDialnexaKnowledgeBase, syncDialnexaKnowledge } from "@/lib/voice/dialnexa/knowledge";
import { planFor } from "@/lib/platform/plan";
import { assertDialnexaNumberAllowed, attachInboundVerified, attachNumber, deleteDialnexaAgent, dialnexaAgentBody, ensureDialnexaWebhook, hangUpOnVoicemail, listDialnexaNumbers, replaceAgentId, requireDialnexaKey, upsertDialnexaAgent } from "@/lib/voice/dialnexa/server";
import { getStack } from "@/lib/voice/profile";
import { isDialnexaAgent } from "@/lib/voice/stack";
import type { AgentRow } from "@/lib/voice/agents/agent";

type Ctx = { params: Promise<{ id: string }> };

/** knowledge written into the live prompt (about 6k tokens); the rest is found with the search tool */
const CALL_KB_CHARS = 24_000;

/**
 * Creates / updates the agent's assistant in the workspace's Vapi account from what is saved
 * in voice_agents, attaches its phone number and knowledge-base tool, and wires the
 * end-of-call report. Workspaces on Dialnexa get a Dialnexa agent instead.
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
    const dialnexaStack = (await getStack(s.workspaceId)) === "dialnexa";
    if (!dialnexaStack && !c.voice?.voiceId) missing.push("a voice"); // Dialnexa has a default voice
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

    if (dialnexaStack) return deployToDialnexa(agent, ws);

    const key = await resolveVapiKey(req, s);
    const token = await workspaceToken(ws);
    const searchBase = knowledgeSearchUrl();
    const kbSearchUrl = searchBase && token ? `${searchBase}?ws=${ws}&agent=${agent.id}&t=${token}` : null;

    const sip = (await getStack(ws)) === "maqsam_vapi"; // no Twilio settings for a SIP trunk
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
            sip,
        });
        if (id && !isDialnexaAgent(id)) {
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

    const row = await saveDeployed(agent, ws, assistantId!, inboundId);

    return {
        agent: row,
        assistantId,
        knowledgeBase: kb.length > 0 && !!kbSearchUrl && c.tools.knowledgeBase,
        sentimentWebhook: !!voiceWebhook.url,
    };
});

async function saveDeployed(agent: AgentRow, ws: string, assistantId: string, inboundId: string | null) {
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
    return row;
}

/** The same deploy on Dialnexa: the knowledge goes into the prompt (and a knowledge base when it is long), and the number is linked there. */
async function deployToDialnexa(agent: AgentRow, ws: string) {
    const c = agent.config;
    const key = await requireDialnexaKey(ws);
    const knowledge = await loadKnowledge(ws, agent.id, CALL_KB_CHARS);
    const oldId = agent.vapi_assistant_id;
    const oldInbound = c.inboundAssistantId ?? null;
    let assistantId = oldId;
    let inboundId = oldInbound;
    let numberNote: string | null = null;
    const kb = await syncDialnexaKnowledge(key, ws, agent.id, knowledge.truncated);
    const attach = kb.ids ? { knowledge_base_ids: kb.ids } : {};
    try {
        const leg = c.direction === "inbound" ? "inbound" : "outbound";
        assistantId = await upsertDialnexaAgent(key, oldId, { ...dialnexaAgentBody(agent, c, leg, knowledge.text), ...attach }, hangUpOnVoicemail(c, leg));
        if (c.direction === "both") inboundId = await upsertDialnexaAgent(key, oldInbound, { ...dialnexaAgentBody({ ...agent, name: `${agent.name} (incoming)` }, c, "inbound", knowledge.text), ...attach }, false);

        if (agent.phone_number_id) {
            const number = await assertDialnexaNumberAllowed(ws, await listDialnexaNumbers(key), agent.phone_number_id);
            if (c.direction === "inbound" && number.shared) throw new HttpError(400, "Shared numbers cannot take incoming calls. Choose a number that is not shared.");
            if (c.direction !== "inbound") await attachNumber(key, assistantId, number.id, "outbound");
            // a campaign with its own incoming agent decides who answers the number
            if (number.shared) {
                if (c.direction === "both") numberNote = "This number is shared, and Dialnexa only lets shared numbers place calls, so the incoming agent has no number. Pick a number that is not shared in step 5 and deploy again.";
            } else if (await numberHasInboundAgent(ws, number.id)) {
                if (c.direction === "both") numberNote = "A campaign on this number already chooses which agent answers it, so the incoming agent was not linked here. Change that in the campaign's Incoming calls settings.";
            } else await attachInboundVerified(key, c.direction === "both" ? inboundId! : assistantId, number.id);
        } else if (c.direction !== "inbound") numberNote = "No phone number is chosen for this agent, so nothing is linked in Dialnexa. Pick one in step 5 and deploy again.";

        if (isDialnexaAgent(oldId) && oldId !== assistantId) await replaceAgentId(key, ws, oldId!, assistantId);
        if (isDialnexaAgent(oldInbound) && oldInbound !== inboundId) await replaceAgentId(key, ws, oldInbound!, inboundId!);
        if (c.direction !== "both" && inboundId) {
            if (isDialnexaAgent(inboundId)) await deleteDialnexaAgent(key, inboundId).catch(() => undefined);
            inboundId = null;
        }
    } catch (e) {
        await db.update(`voice_agents?id=${eq(agent.id)}`, { last_error: (e as Error).message.slice(0, 500), vapi_assistant_id: assistantId, config: { ...c, inboundAssistantId: inboundId } });
        throw e;
    }
    const row = await saveDeployed(agent, ws, assistantId!, inboundId);
    // the old knowledge base is free to delete once the published agents point elsewhere
    if (kb.replaced) await deleteDialnexaKnowledgeBase(key, kb.replaced);
    // a re-created incoming agent has to be put back on its campaign's number
    await syncDialnexaInbound({ workspaceId: ws, force: true });
    // the call webhook brings the transcript back for the sentiment analysis; set it up now if it is missing
    const why: { reason?: string } = {};
    const wanted = c.dialnexa?.postCallData !== false;
    const webhook = wanted ? await ensureDialnexaWebhook(ws, why).catch((e) => ((why.reason = (e as Error).message), false)) : false;
    return { agent: row, assistantId, knowledgeBase: kb.ok, sentimentWebhook: webhook, numberNote, webhookNote: webhook || !wanted ? null : why.reason || "Dialnexa's call webhook is not set up" };
}
