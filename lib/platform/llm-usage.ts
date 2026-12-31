/**
 * Records what every AI model call cost (public.ai_usage_log). Recording never breaks the feature that made
 * the call: any problem (table not created yet, odd response) is swallowed.
 * Costs are tokens × list price; the provider's invoice is the final word.
 */
import { db, supabaseConfigured } from "@/lib/supabase/admin";

// kept here (not imported from ./api) because a client component reaches this file and ./api needs next/headers
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** USD per 1M tokens: [input, cached input, output]. Longest matching model name wins. Reviewed 2026-12. */
const PRICES: Record<string, [number, number, number]> = {
    "gpt-6-luna": [0.1, 0.01, 0.5],
    "gpt-6-sol": [2, 0.2, 10],
    "gpt-5": [1.25, 0.125, 10],
    "gpt-5-mini": [0.25, 0.025, 2],
    "gpt-4.1": [2, 0.5, 8],
    "gpt-4.1-mini": [0.4, 0.1, 1.6],
    "gpt-4o": [2.5, 1.25, 10],
    "gpt-4o-mini": [0.15, 0.075, 0.6],
    "gpt-4o-transcribe": [2.5, 2.5, 10],
    "gpt-4o-mini-transcribe": [1.25, 1.25, 5],
    "claude-opus-5-5": [4, 0.4, 20],
    "claude-sonnet-5-5": [2, 0.2, 10],
    "claude-haiku-5-5": [0.1, 0.01, 0.5],
    "claude-sonnet-4-6": [3, 0.3, 15],
    "claude-sonnet-4-5": [3, 0.3, 15],
    "claude-haiku-4-5": [1, 0.1, 5],
    // the sorting models answer with no output tokens
    "gemini-decision-1": [0.1, 0.1, 0],
    "gemini-decision-2": [0.1, 0.1, 0],
};

export function llmCost(model: string, input: number, cached: number, output: number): number | null {
    const name = model.toLowerCase().replace(/^(openai|google|anthropic)\//, "");
    const key = Object.keys(PRICES)
        .filter((k) => name === k || name.startsWith(`${k}-`))
        .sort((a, b) => b.length - a.length)[0];
    if (!key) return null;
    const [i, c, o] = PRICES[key];
    return (input * i + cached * c + output * o) / 1_000_000;
}

export type LlmUsageReport = { provider: string; model: string; input: number; cached: number; output: number };
export type LlmMeta = {
    feature: string;
    workspaceId?: string | null;
    callId?: string | null;
    keyOwner?: "platform" | "workspace";
    /** Opt-in: called once with the tokens a successful reply reported (used by email to charge credits). */
    onUsage?: (u: LlmUsageReport) => Promise<void> | void;
};
export type LlmUse = LlmMeta & { provider: string; model: string; input?: number; cached?: number; output?: number };

export async function recordLlm(u: LlmUse): Promise<void> {
    if (!supabaseConfigured()) return;
    const input = Math.max(0, Math.round(u.input ?? 0));
    const cached = Math.max(0, Math.round(u.cached ?? 0));
    const output = Math.max(0, Math.round(u.output ?? 0));
    try {
        await db.insert("ai_usage_log", {
            workspace_id: u.workspaceId && UUID.test(u.workspaceId) ? u.workspaceId : null,
            key_owner: u.keyOwner ?? "platform",
            provider: u.provider,
            model: u.model,
            feature: u.feature,
            input_tokens: input,
            cached_input_tokens: cached,
            output_tokens: output,
            cost_usd: input + cached + output ? llmCost(u.model, input, cached, output) : null,
            call_id: u.callId ?? null,
        });
    } catch (e) {
        console.warn("[ai-usage] not recorded:", (e as Error).message.slice(0, 160));
    }
}

const providerOf = (url: string) =>
    url.includes("anthropic") ? "anthropic" : url.includes("openrouter") ? "openrouter" : url.includes("googleapis") ? "google" : "openai";

/** fetch() for a model API that also records the tokens the reply reports. Same arguments and result. */
export function llmFetch(meta: LlmMeta) {
    return async (url: string, init?: RequestInit): Promise<Response> => {
        const res = await fetch(url, init);
        try {
            if (!res.ok || !(res.headers.get("content-type") || "").includes("json")) return res;
            const json = await res.clone().json();
            const usage = json?.usage ?? json?.usageMetadata ?? {};
            const provider = providerOf(url);
            const asked = typeof init?.body === "string" ? JSON.parse(init.body)?.model : init?.body instanceof FormData ? String(init.body.get("model") || "") : "";
            const model = String(json?.model || asked || url.match(/models\/([^:/?]+)/)?.[1] || "unknown");
            const cached = Number(usage.prompt_tokens_details?.cached_tokens ?? usage.cache_read_input_tokens ?? usage.cachedContentTokenCount ?? 0);
            // OpenAI and Gemini count cached tokens inside the prompt total, Anthropic counts them apart
            // the sorting (decisions) models name theirs total_input_tokens
            const prompt = Number(usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount ?? usage.total_input_tokens ?? usage.totalInputTokens ?? usage.total_tokens ?? 0);
            const { onUsage, ...rest } = meta;
            const report: LlmUsageReport = {
                provider,
                model,
                input: provider === "anthropic" ? prompt + Number(usage.cache_creation_input_tokens ?? 0) : Math.max(0, prompt - cached),
                cached,
                output: Number(usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount ?? usage.total_output_tokens ?? usage.totalOutputTokens ?? 0),
            };
            await recordLlm({ ...rest, ...report });
            if (onUsage) {
                try {
                    await onUsage(report);
                } catch (e) {
                    console.warn("[ai-usage] onUsage failed:", (e as Error).message.slice(0, 160));
                }
            }
        } catch {
            /* not JSON after all: nothing to record */
        }
        return res;
    };
}
