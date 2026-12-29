"use client";

import { useCallback, useEffect, useState } from "react";
import { useCredentials } from "@/lib/saas/integrations";
import { useVoiceProfile } from "@/lib/voice/use-profile";
import { usePersistentState } from "@/lib/saas/store";
import { DEFAULT_ANALYSIS, VAPI_BACKGROUND, VAPI_LANGUAGES, VAPI_VOICES } from "./catalog";
import type { AnalysisSettings, DeployableAgent } from "./catalog";
import type { VoiceAgent } from "@/lib/voice/agents/templates";

export type VapiNumber = { id: string; number: string; name: string | null; provider: string; assistantId: string | null; status: string | null; shared?: boolean };
export type VapiCall = {
    id: string;
    assistantId: string | null;
    phoneNumberId: string | null;
    type: string | null;
    status: string | null;
    customerNumber: string | null;
    customerName: string | null;
    startedAt: string | null;
    durationSeconds: number | null;
    endedReason: string | null;
    cost: number | null;
    summary: string | null;
    transcript: string | null;
    recordingUrl: string | null;
};
export type CallAnalysis = {
    call_id: string;
    sentiment: string | null;
    lead_status: string | null;
    call_outcome: string | null;
    is_voicemail: boolean;
    is_positive: boolean;
    note: string | null;
    next_action: string | null;
    appointment_time: string | null;
    interest_score: number | null;
    analysis_error: string | null;
};

async function request<T>(path: string, init: RequestInit & { vapiKey?: string } = {}): Promise<T> {
    const { vapiKey, ...rest } = init;
    const res = await fetch(path, {
        ...rest,
        headers: { "Content-Type": "application/json", ...(vapiKey ? { "x-vapi-key": vapiKey } : {}), ...(rest.headers ?? {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data as T;
}

/** Tenant's call-analysis (sentiment) settings, edited under Voice → Call analysis. */
export function useAnalysisSettings() {
    return usePersistentState<AnalysisSettings>("voice.analysis", DEFAULT_ANALYSIS);
}

/** Normalises agents saved before the Vapi catalogue existed. */
export function toDeployable(a: VoiceAgent, bookingLink?: string): DeployableAgent {
    return {
        name: a.name,
        direction: a.direction,
        language: VAPI_LANGUAGES.some((l) => l.label === a.language) ? a.language : a.language.startsWith("Hinglish") ? VAPI_LANGUAGES[1].label : "English",
        firstMessage: a.firstMessage,
        voiceId: VAPI_VOICES.some((v) => v.id === a.voiceId) ? a.voiceId : VAPI_VOICES[0].id,
        stability: a.stability,
        llmProvider: a.llmProvider,
        model: a.model,
        systemPrompt: a.systemPrompt,
        temperature: a.temperature,
        interruption: a.interruption,
        maxDuration: a.maxDuration,
        endCallPhrases: a.endCallPhrases,
        voicemail: a.voicemail,
        voicemailMessage: a.voicemailMessage,
        recording: a.recording,
        backgroundSound: VAPI_BACKGROUND.some((b) => b.value === a.backgroundSound) ? a.backgroundSound : "office",
        tools: a.tools,
        bookingLink,
    };
}

/** All Vapi / Twilio calls go through here. Keys live only in Supabase Vault; the server attaches them. */
export function useVoiceApi() {
    const { records, loaded, connect: saveCredential, disconnect: removeCredential } = useCredentials();
    // no key is ever held in the browser — the API routes use the workspace keys from Vault
    const vapiKey = "";
    const twilioSid = "";
    const twilioToken = "";
    // "vapi" = the AI voice account and "twilio" = the phone line of the workspace's setup
    const { stack, loaded: profileLoaded } = useVoiceProfile();
    const serverVapi = records[stack === "dialnexa" ? "dialnexa" : "vapi"]?.status === "connected";
    const serverTwilio = records[stack === "dialnexa" ? "dialnexa" : stack === "maqsam_vapi" ? "maqsam" : "twilio"]?.status === "connected";

    /** Verifies with the provider and saves the key for the workspace (Supabase Vault). */
    const connect = useCallback(
        async (id: string, values: Record<string, string>, account?: string) => {
            await saveCredential(id, values, account);
            window.dispatchEvent(new Event("sp:server-creds"));
        },
        [saveCredential],
    );
    const disconnect = useCallback(
        async (id: string) => {
            await removeCredential(id);
            window.dispatchEvent(new Event("sp:server-creds"));
        },
        [removeCredential],
    );

    const verifyVapi = useCallback((key: string) => request<{ assistants: number; phoneNumbers: number; analysisWebhookConfigured: boolean }>("/api/voice/vapi/verify", { method: "POST", vapiKey: key }), []);

    const listNumbers = useCallback(() => request<{ numbers: VapiNumber[] }>("/api/voice/vapi/phone-numbers", { vapiKey }), [vapiKey]);
    const listAssistants = useCallback(
        () => request<{ assistants: { id: string; name: string; model: string | null; voice: string | null; analysisConnected: boolean }[] }>("/api/voice/vapi/assistants", { vapiKey }),
        [vapiKey],
    );
    const deployAgent = useCallback(
        (agent: DeployableAgent, analysis: AnalysisSettings, existingId?: string) =>
            request<{ id: string; webhook: boolean }>(existingId ? `/api/voice/vapi/assistants/${existingId}` : "/api/voice/vapi/assistants", {
                method: existingId ? "PATCH" : "POST",
                vapiKey,
                body: JSON.stringify({ agent, analysis }),
            }),
        [vapiKey],
    );
    const wireAnalysis = useCallback(
        (assistantId: string, analysis: AnalysisSettings) =>
            request<{ id: string; webhook: boolean }>(`/api/voice/vapi/assistants/${assistantId}`, { method: "PATCH", vapiKey, body: JSON.stringify({ analysis, wiringOnly: true }) }),
        [vapiKey],
    );
    const importTwilioNumber = useCallback(
        (number: string, assistantId?: string, name?: string) =>
            request<{ id: string; number: string }>("/api/voice/vapi/phone-numbers", {
                method: "POST",
                vapiKey,
                body: JSON.stringify({ number, twilioAccountSid: twilioSid, twilioAuthToken: twilioToken, assistantId, name }),
            }),
        [vapiKey, twilioSid, twilioToken],
    );
    const assignNumber = useCallback(
        (numberId: string, assistantId: string | null) => request(`/api/voice/vapi/phone-numbers/${numberId}`, { method: "PATCH", vapiKey, body: JSON.stringify({ assistantId }) }),
        [vapiKey],
    );
    const removeNumber = useCallback((numberId: string) => request(`/api/voice/vapi/phone-numbers/${numberId}`, { method: "DELETE", vapiKey }), [vapiKey]);
    const placeCall = useCallback(
        (p: { assistantId: string; phoneNumberId: string; customerNumber: string; customerName?: string; variables?: Record<string, string> }) =>
            request<{ id: string; status: string }>("/api/voice/vapi/calls", { method: "POST", vapiKey, body: JSON.stringify(p) }),
        [vapiKey],
    );
    const listCalls = useCallback((assistantId?: string) => request<{ calls: VapiCall[] }>(`/api/voice/vapi/calls?limit=100${assistantId ? `&assistantId=${assistantId}` : ""}`, { vapiKey }), [vapiKey]);
    const listAnalyses = useCallback(() => request<{ configured: boolean; analyses: CallAnalysis[]; error?: string }>("/api/voice/analyses"), []);

    const twilioCall = useCallback(
        <T,>(action: "verify" | "search" | "buy" | "countries" | "geo" | "geo-set" | "usage" | "release", extra: Record<string, string> = {}, creds?: { accountSid: string; authToken: string }) =>
            request<T>("/api/voice/twilio", { method: "POST", body: JSON.stringify({ action, accountSid: creds?.accountSid ?? twilioSid, authToken: creds?.authToken ?? twilioToken, ...extra }) }),
        [twilioSid, twilioToken],
    );

    return {
        vapiKey,
        vapiConnected: serverVapi,
        twilioConnected: serverTwilio,
        /** false until the workspace's saved keys have been checked */
        credsLoaded: loaded && profileLoaded,
        stack,
        /** keys are saved for the workspace, so scheduled calls can be placed */
        vapiSavedForWorkspace: serverVapi,
        twilioSavedForWorkspace: serverTwilio,
        workspaceStorage: true,
        connect,
        disconnect,
        verifyVapi,
        listNumbers,
        listAssistants,
        deployAgent,
        wireAnalysis,
        importTwilioNumber,
        assignNumber,
        removeNumber,
        placeCall,
        listCalls,
        listAnalyses,
        twilioCall,
    };
}
