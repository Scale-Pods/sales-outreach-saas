import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { resolveVapiKey, vapi } from "@/lib/voice/vapi/server";
import { db, eq } from "@/lib/supabase/admin";
import { cleanAnalysis, cleanConfig, getAgent, variablesOf } from "@/lib/voice/agents/server";
import { planFor } from "@/lib/platform/plan";
import { removeDialnexaKnowledge } from "@/lib/voice/dialnexa/knowledge";
import { keepWithinPlan } from "@/lib/voice/agents/plan-rules";
import { deleteDialnexaAgent, dialnexaKey } from "@/lib/voice/dialnexa/server";
import { isDialnexaAgent } from "@/lib/voice/stack";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (_req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const agent = await getAgent(s.workspaceId, (await ctx.params).id);
    const kb = await db.get<any[]>(`voice_kb_sources?workspace_id=${eq(s.workspaceId)}&agent_id=${eq(agent.id)}&select=id,status,chunks`).catch(() => []);
    return { agent: { ...agent, kb: { sources: kb.length, ready: kb.filter((k) => k.status === "ready").length, chunks: kb.reduce((n, k) => n + (k.chunks || 0), 0) } } };
});

/** Autosave from the builder: every step change and every edit (debounced) lands here. */
export const PUT = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const agent = await getAgent(s.workspaceId, (await ctx.params).id);
    const b = (await req.json().catch(() => ({}))) as Record<string, any>;
    const p: Record<string, unknown> = {};
    if (b.name !== undefined) {
        const n = String(b.name).trim().slice(0, 40);
        if (!n) throw new HttpError(400, "Give your agent a name");
        p.name = n;
    }
    if (b.step !== undefined) p.step = Math.max(0, Math.min(20, Math.round(Number(b.step) || 0)));
    if (b.config !== undefined) {
        const c = cleanConfig(b.config);
        c.inboundAssistantId = agent.config.inboundAssistantId ?? null; // only deploy may set it
        p.config = c;
        p.variables = variablesOf(c);
    }
    if (b.analysis !== undefined) p.analysis = { ...agent.analysis, ...cleanAnalysis(b.analysis) };
    if (b.phone_number_id !== undefined) p.phone_number_id = b.phone_number_id ? String(b.phone_number_id).slice(0, 64) : null;
    if (b.ring_timeout_seconds !== undefined) {
        const r = Math.round(Number(b.ring_timeout_seconds));
        if (!(r >= 10 && r <= 60)) throw new HttpError(400, "Ring timeout must be between 10 and 60 seconds");
        p.ring_timeout_seconds = r;
    }
    if (b.status !== undefined && ["draft", "live", "paused"].includes(b.status)) p.status = b.status;
    if (!Object.keys(p).length) return { agent };
    if (p.config || p.analysis) keepWithinPlan((await planFor(s.workspaceId)).limits, agent, p);
    const [row] = await db.update<any[]>(`voice_agents?id=${eq(agent.id)}&workspace_id=${eq(s.workspaceId)}`, p);
    return { agent: row };
});

/** Deletes the agent (and its knowledge base). ?vapi=1 also deletes the assistant in Vapi (or Dialnexa). */
export const DELETE = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const agent = await getAgent(s.workspaceId, (await ctx.params).id);
    if (agent.vapi_assistant_id) {
        const used = await db.get<any[]>(`campaigns?workspace_id=${eq(s.workspaceId)}&voice_assistant_id=${eq(agent.vapi_assistant_id)}&status=eq.active&select=id,name`);
        if (used.length) throw new HttpError(409, `“${used[0].name}” is an active campaign using this agent. Pause it or pick another agent first.`);
    }
    if (new URL(req.url).searchParams.get("vapi") === "1") {
        for (const id of [agent.vapi_assistant_id, agent.config.inboundAssistantId]) {
            if (!id) continue;
            const main = id === agent.vapi_assistant_id;
            try {
                if (isDialnexaAgent(id)) {
                    const key = await dialnexaKey(s.workspaceId);
                    if (key) await deleteDialnexaAgent(key, id);
                } else await vapi(await resolveVapiKey(req, s), `/assistant/${id}`, { method: "DELETE" });
            } catch (e) {
                if (main && !/not found|404/i.test((e as Error).message)) throw e;
            }
        }
    }
    // a campaign must not keep pointing incoming calls at a deleted agent
    const gone = [agent.vapi_assistant_id, agent.config.inboundAssistantId].filter(Boolean);
    if (gone.length) {
        await db.update(`campaigns?workspace_id=${eq(s.workspaceId)}&voice_inbound_assistant_id=in.(${gone.join(",")})`, { voice_inbound_assistant_id: null, voice_inbound_hours: null }).catch(() => undefined);
    }
    await removeDialnexaKnowledge(await dialnexaKey(s.workspaceId).catch(() => null), s.workspaceId, agent.id);
    await db.remove(`voice_agents?id=${eq(agent.id)}&workspace_id=${eq(s.workspaceId)}`);
    return { ok: true };
});
