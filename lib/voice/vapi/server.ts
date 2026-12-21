/**
 * Vapi + Twilio access for the voice channel (server only): the workspace's stored keys,
 * REST helpers with readable errors, and the webhook Vapi posts call events to.
 */
import { db, supabaseConfigured } from "@/lib/supabase/admin";
import { HttpError, UUID, requireWorkspace } from "@/lib/platform/api";
import type { SessionWorkspace } from "@/lib/platform/api";
import { vapiEventsUrl, webhookSecret } from "@/lib/voice/engine/config";

/** Credential saved for the workspace in Supabase Vault (null when none / no Supabase). */
export async function storedCredential(workspaceId: string, provider: "vapi" | "twilio" | "dialnexa" | "maqsam"): Promise<Record<string, string> | null> {
    if (!supabaseConfigured() || !UUID.test(workspaceId)) return null;
    try {
        return (await db.rpc<Record<string, string> | null>("voice_get_credential", { p_workspace_id: workspaceId, p_provider: provider })) ?? null;
    } catch {
        return null;
    }
}

export function vapiKeyFrom(req: Request) {
    const key = req.headers.get("x-vapi-key")?.trim();
    if (!key || key.length < 10) throw new HttpError(400, "Connect your Vapi private API key first (Voice → Vapi setup).");
    return key;
}

/** Vapi key from the request header, else the one saved for the workspace. */
export async function resolveVapiKey(req: Request, ws?: SessionWorkspace): Promise<string> {
    const header = req.headers.get("x-vapi-key")?.trim();
    if (header && header.length >= 10) return header;
    const s = ws ?? (await requireWorkspace());
    const key = (await storedCredential(s.workspaceId, "vapi"))?.apiKey;
    if (!key) throw new HttpError(400, "Connect your Vapi private API key first (Voice → Agent studio → Vapi setup).");
    return key;
}

/** Calls the Vapi REST API with the tenant's private key and surfaces Vapi's own error message. */
export async function vapi<T = any>(apiKey: string, path: string, init: { method?: string; body?: unknown; query?: Record<string, string | number | undefined> } = {}): Promise<T> {
    const url = new URL(`https://api.vapi.ai${path}`);
    for (const [k, v] of Object.entries(init.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    const res = await fetch(url, {
        method: init.method ?? "GET",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
    }).catch(() => {
        throw new HttpError(502, "Could not reach Vapi — check your connection and try again.");
    });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
        if (res.status === 401 || res.status === 403) throw new HttpError(400, "Vapi rejected the API key. Use the PRIVATE key from dashboard.vapi.ai → API Keys.");
        const msg = Array.isArray(data?.message) ? data.message.join("; ") : data?.message || data?.error || `Vapi returned HTTP ${res.status}`;
        throw new HttpError(res.status >= 500 ? 502 : 400, `Vapi: ${msg}`);
    }
    return data as T;
}

/** Calls the Twilio REST API (Basic auth with Account SID + Auth Token). */
export async function twilio<T = any>(sid: string, token: string, path: string, init: { method?: string; form?: Record<string, string>; query?: Record<string, string | undefined> } = {}): Promise<T> {
    if (!/^AC[0-9a-f]{32}$/i.test(sid)) throw new HttpError(400, "Account SID should start with AC followed by 32 characters.");
    if (!token || token.length < 16) throw new HttpError(400, "Enter your Twilio Auth Token.");
    const url = new URL(`https://api.twilio.com/2010-04-01/Accounts/${sid}${path}`);
    for (const [k, v] of Object.entries(init.query ?? {})) if (v) url.searchParams.set(k, v);
    const res = await fetch(url, {
        method: init.method ?? "GET",
        headers: {
            Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
            ...(init.form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body: init.form ? new URLSearchParams(init.form).toString() : undefined,
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
    }).catch(() => {
        throw new HttpError(502, "Could not reach Twilio.");
    });
    const data = safeJson(await res.text());
    if (!res.ok) {
        if (res.status === 401) throw new HttpError(400, "Twilio rejected the Account SID / Auth Token.");
        throw new HttpError(400, `Twilio: ${data?.message || `HTTP ${res.status}`}`);
    }
    return data as T;
}

function safeJson(text: string) {
    try {
        return JSON.parse(text);
    } catch {
        return { message: text.slice(0, 200) };
    }
}

/** Vapi → app webhook for every assistant ScalePods deploys (voice engine, see lib/voice/engine/config.ts). */
export const voiceWebhook = {
    get url() {
        return vapiEventsUrl() ?? undefined;
    },
    get secret() {
        return webhookSecret() || undefined;
    },
};
