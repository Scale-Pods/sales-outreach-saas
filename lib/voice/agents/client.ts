"use client";

import { useCallback, useEffect, useState } from "react";
import type { AgentRow } from "./agent";

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init.headers ?? {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data as T;
}

/** The workspace's agents (stored in Supabase, shared by everyone in the workspace). */
export function useAgents() {
    const [agents, setAgents] = useState<AgentRow[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(async () => {
        try {
            const r = await api<{ agents: AgentRow[] }>("/api/voice/agents");
            setAgents(r.agents);
            setError(null);
        } catch (e) {
            setError((e as Error).message);
            setAgents((a) => a ?? []);
        }
    }, []);
    useEffect(() => {
        load();
    }, [load]);
    return { agents, error, reload: load };
}

export const agentApi = {
    create: (body: { templateId?: string; name?: string }) => api<{ agent: AgentRow }>("/api/voice/agents", { method: "POST", body: JSON.stringify(body) }),
    save: (id: string, patch: Record<string, unknown>) => api<{ agent: AgentRow }>(`/api/voice/agents/${id}`, { method: "PUT", body: JSON.stringify(patch) }),
    remove: (id: string, alsoVapi: boolean) => api(`/api/voice/agents/${id}${alsoVapi ? "?vapi=1" : ""}`, { method: "DELETE" }),
    deploy: (id: string) => api<{ agent: AgentRow; assistantId: string; knowledgeBase: boolean; sentimentWebhook: boolean; webhookNote?: string | null; numberNote?: string | null }>(`/api/voice/agents/${id}/deploy`, { method: "POST" }),
    testCall: (id: string, to: string, variables: Record<string, string>) =>
        api<{ id: string; status: string }>(`/api/voice/agents/${id}/test-call`, { method: "POST", body: JSON.stringify({ to, variables }) }),
};
