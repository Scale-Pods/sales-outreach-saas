import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { TEMPLATES, configFromAgentTemplate, configFromLegacy, defaultAnalysis, defaultConfig, normaliseConfig } from "@/lib/voice/agents/agent";
import type { AgentRow } from "@/lib/voice/agents/agent";
import { cleanConfig, missingTable, variablesOf } from "@/lib/voice/agents/server";
import { agentCount, assertCanAddAgent, planFor } from "@/lib/platform/plan";
import { PLAN_LIMITS, templateAllowed, templateTier } from "@/lib/platform/plan-limits";

/** Agents of the signed-in user's workspace (+ knowledge-base counts). */
export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    const [agents, kb] = await Promise.all([
        db.get<AgentRow[]>(`voice_agents?workspace_id=${eq(s.workspaceId)}&select=*&order=updated_at.desc`).catch(missingTable),
        db.get<{ agent_id: string | null; status: string; chunks: number }[]>(`voice_kb_sources?workspace_id=${eq(s.workspaceId)}&select=agent_id,status,chunks`).catch(() => []),
    ]);
    return {
        agents: agents.map((a) => {
            const mine = kb.filter((k) => k.agent_id === a.id);
            return {
                ...a,
                config: normaliseConfig(a.config),
                kb: { sources: mine.length, ready: mine.filter((k) => k.status === "ready").length, chunks: mine.reduce((n, k) => n + (k.chunks || 0), 0) },
            };
        }),
    };
});

/**
 * Creates an agent.
 *  { templateId }      from a template
 *  { legacy: [...] }   one-time import of agents saved in this browser before agents moved to the database
 *  {}                  blank agent
 */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const b = (await req.json().catch(() => ({}))) as { templateId?: string; legacy?: any[]; name?: string };
    const ws = (await db.get<{ name: string }[]>(`workspaces?id=${eq(s.workspaceId)}&select=name`))[0];
    const business = (ws?.name ?? "").replace(/'s workspace$/i, "");

    if (Array.isArray(b.legacy)) {
        const existing = await db.get<{ vapi_assistant_id: string | null; name: string }[]>(`voice_agents?workspace_id=${eq(s.workspaceId)}&select=vapi_assistant_id,name`).catch(missingTable);
        const rows = b.legacy.slice(0, 50).flatMap((a) => {
            try {
                const x = configFromLegacy(a);
                if (x.vapiAssistantId && existing.some((e) => e.vapi_assistant_id === x.vapiAssistantId)) return [];
                if (!x.vapiAssistantId && existing.some((e) => e.name === x.name)) return [];
                const config = cleanConfig(x.config);
                return [{
                    workspace_id: s.workspaceId,
                    created_by: s.userId,
                    name: String(x.name || "Imported agent").slice(0, 40),
                    status: x.vapiAssistantId ? "live" : "draft",
                    config,
                    analysis: defaultAnalysis(),
                    variables: variablesOf(config),
                    vapi_assistant_id: x.vapiAssistantId ?? null,
                    phone_number_id: x.phoneNumberId ?? null,
                }];
            } catch {
                return [];
            }
        });
        const { limits } = await planFor(s.workspaceId);
        const fits = limits.agents < 0 ? rows : rows.slice(0, Math.max(0, limits.agents - (await agentCount(s.workspaceId))));
        if (fits.length) await db.insert("voice_agents", fits);
        return { imported: fits.length };
    }

    await assertCanAddAgent(s.workspaceId);
    let name = String(b.name || "Untitled agent").slice(0, 40);
    let config = defaultConfig({ businessName: business });
    let analysis = defaultAnalysis();
    if (b.templateId) {
        const t = TEMPLATES.find((x) => x.id === b.templateId);
        if (!t) throw new HttpError(400, "Unknown template");
        if (!templateAllowed((await planFor(s.workspaceId)).tier, t.id)) throw new HttpError(402, `This template is on the ${PLAN_LIMITS[templateTier(t.id)].name} plan and above. Upgrade your plan in Billing, or build the agent from scratch.`);
        ({ name, config, analysis } = configFromAgentTemplate(t, business));
    }
    const [row] = await db
        .insert<AgentRow[]>("voice_agents", {
            workspace_id: s.workspaceId,
            created_by: s.userId,
            name,
            config,
            analysis,
            variables: variablesOf(config),
        })
        .catch(missingTable);
    return { agent: { ...row, config: normaliseConfig(row.config) } };
});
