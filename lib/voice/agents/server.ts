/** Server-only helpers for public.voice_agents (always scoped to the session's workspace). */
import { HttpError } from "@/lib/platform/api";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { extractVariables, normaliseConfig } from "./agent";
import type { AgentAnalysis, AgentConfig, AgentRow } from "./agent";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A clear message when the 20261127 migration has not been run yet. */
export function missingTable(e: unknown): never {
    if (e instanceof SupabaseError && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message))) {
        throw new HttpError(503, "Run supabase/migrations/voice/20261127_voice_agents_kb.sql in the Supabase SQL editor first (agents and knowledge base tables are missing).");
    }
    throw e;
}

export async function getAgent(workspaceId: string, id: string): Promise<AgentRow> {
    if (!UUID.test(id)) throw new HttpError(404, "Agent not found");
    const rows = await db.get<AgentRow[]>(`voice_agents?id=${eq(id)}&workspace_id=${eq(workspaceId)}&select=*`).catch(missingTable);
    if (!rows[0]) throw new HttpError(404, "Agent not found");
    rows[0].config = normaliseConfig(rows[0].config);
    return rows[0];
}

const LIST = (v: unknown, max = 20) =>
    Array.isArray(v) ? v.map((x) => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, max) : undefined;

/** Whitelists the per-agent analysis settings. */
export function cleanAnalysis(a: any): AgentAnalysis {
    const out: AgentAnalysis = {};
    if (!a || typeof a !== "object") return out;
    if (a.analysis_prompt !== undefined) out.analysis_prompt = a.analysis_prompt ? String(a.analysis_prompt).slice(0, 12000) : null;
    for (const k of ["sentiment_labels", "lead_statuses", "positive_labels"] as const) {
        const l = LIST(a[k]);
        if (l && l.length) out[k] = l;
    }
    if (a.short_call_seconds !== undefined) out.short_call_seconds = Math.max(0, Math.min(120, Math.round(Number(a.short_call_seconds) || 0)));
    for (const k of ["alert_webhook_url", "crm_webhook_url"] as const) {
        if (a[k] === undefined) continue;
        const v = String(a[k] || "").trim();
        if (v && !/^https:\/\//.test(v)) throw new HttpError(400, `${k.replace(/_/g, " ")} must start with https://`);
        out[k] = v || null;
    }
    for (const k of ["stop_on_positive", "stop_on_dnd"] as const) if (a[k] !== undefined) out[k] = !!a[k];
    if (a.preset_id !== undefined) out.preset_id = a.preset_id ? String(a.preset_id).slice(0, 40) : null;
    if (a.alert_emails !== undefined) {
        const list = (Array.isArray(a.alert_emails) ? a.alert_emails : String(a.alert_emails || "").split(/[,;\s]+/))
            .map((e: unknown) => String(e).trim().toLowerCase())
            .filter(Boolean);
        const bad = list.find((e: string) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
        if (bad) throw new HttpError(400, `"${bad}" is not a valid e-mail address`);
        out.alert_emails = [...new Set(list)].slice(0, 10) as string[];
    }
    if (a.not_picked_labels !== undefined) {
        const ok = ["voicemail", "gatekeeper", "ai_screener"];
        out.not_picked_labels = [...new Set((Array.isArray(a.not_picked_labels) ? a.not_picked_labels : []).map(String).filter((x: string) => ok.includes(x)))] as AgentAnalysis["not_picked_labels"];
    }
    if (a.alert_statuses !== undefined) out.alert_statuses = (Array.isArray(a.alert_statuses) ? a.alert_statuses : []).map((x: unknown) => String(x).slice(0, 60)).slice(0, 30);
    return out;
}

/** Limits sizes of user text so a row can never blow up. */
export function cleanConfig(c: any): AgentConfig {
    const x = normaliseConfig(c);
    x.personaName = x.personaName.slice(0, 40);
    x.businessName = x.businessName.slice(0, 80);
    x.firstMessage = x.firstMessage.slice(0, 1000);
    x.inboundFirstMessage = x.inboundFirstMessage.slice(0, 1000);
    x.customUseCase = x.customUseCase.slice(0, 1000);
    x.useCase = String(x.useCase || "Sales").slice(0, 60);
    x.maxDurationMinutes = Math.min(60, Math.max(1, Math.round(Number(x.maxDurationMinutes) || 5)));
    x.silenceTimeoutSeconds = Math.min(600, Math.max(10, Math.round(Number(x.silenceTimeoutSeconds) || 15)));
    x.systemPrompt = x.systemPrompt.slice(0, 30000);
    x.voicemailMessage = (x.voicemailMessage || "").slice(0, 500);
    x.inboundSystemPrompt = x.inboundSystemPrompt.slice(0, 30000);
    x.templateId = x.templateId ? String(x.templateId).slice(0, 40) : null;
    x.testVariables = Object.fromEntries(Object.entries(x.testVariables || {}).slice(0, 40).map(([k, v]) => [k.slice(0, 40), String(v ?? "").slice(0, 300)]));
    return x;
}

export const variablesOf = (c: AgentConfig) => extractVariables(c);

/** Workspace secret used in tool URLs (proves which workspace a knowledge-base tool call is for). */
export async function workspaceToken(workspaceId: string): Promise<string | null> {
    const r = await db.get<{ webhook_token: string }[]>(`workspace_voice_settings?workspace_id=${eq(workspaceId)}&select=webhook_token`);
    return r[0]?.webhook_token ?? null;
}
