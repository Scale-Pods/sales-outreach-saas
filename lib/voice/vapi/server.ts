import { cookies } from "next/headers";
import { jwtVerify } from "jose";
import { createHmac } from "crypto";
import { NextResponse } from "next/server";
import { SupabaseError, db, ensureWorkspace, supabaseConfigured } from "@/lib/supabase/admin";

const JWT_SECRET = process.env.JWT_SECRET || "your-fallback-secret-change-this";

export class HttpError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }
}

/** Signed-in user's email, or throws 401. */
export async function requireSession(): Promise<string> {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) throw new HttpError(401, "Not signed in");
    try {
        const { payload } = await jwtVerify(token, new TextEncoder().encode(JWT_SECRET));
        return String(payload.email || payload.sub || "unknown");
    } catch {
        throw new HttpError(401, "Session expired — sign in again");
    }
}

/** Legacy tenant id for demo mode without Supabase (HMAC of the login). */
export function workspaceIdFor(email: string) {
    return "ws_" + createHmac("sha256", JWT_SECRET).update(email.trim().toLowerCase()).digest("hex").slice(0, 24);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SessionWorkspace = { email: string; userId: string | null; workspaceId: string; real: boolean };

/**
 * Signed-in user + their workspace. `real` = a Supabase workspace (uuid) that the
 * scheduler / n8n can use. Demo sessions without Supabase get the legacy ws_ id.
 */
export async function requireWorkspace(): Promise<SessionWorkspace> {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) throw new HttpError(401, "Not signed in");
    let payload: Record<string, unknown>;
    try {
        payload = (await jwtVerify(token, new TextEncoder().encode(JWT_SECRET))).payload as Record<string, unknown>;
    } catch {
        throw new HttpError(401, "Session expired — sign in again");
    }
    const email = String(payload.email || "");
    const userId = typeof payload.userId === "string" && UUID.test(payload.userId) ? payload.userId : null;
    if (typeof payload.workspaceId === "string" && UUID.test(payload.workspaceId)) {
        return { email, userId, workspaceId: payload.workspaceId, real: true };
    }
    if (userId && supabaseConfigured()) {
        const ws = await ensureWorkspace(userId, `${email.split("@")[0]}'s workspace`);
        return { email, userId, workspaceId: ws, real: true };
    }
    return { email, userId, workspaceId: workspaceIdFor(email), real: false };
}

/** Same, but the route needs Supabase (campaigns, settings, stored keys). */
export async function requireRealWorkspace(): Promise<SessionWorkspace & { userId: string }> {
    const s = await requireWorkspace();
    if (!supabaseConfigured()) throw new HttpError(503, "Supabase is not configured on the server. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to .env.local and restart.");
    if (!s.real || !s.userId) throw new HttpError(401, "Please sign out and sign in again to load your workspace.");
    return s as SessionWorkspace & { userId: string };
}

/** Credential saved for the workspace in Supabase Vault (null when none / no Supabase). */
export async function storedCredential(workspaceId: string, provider: "vapi" | "twilio"): Promise<Record<string, string> | null> {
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

/** Wraps a route handler with consistent JSON errors. */
export function handle(fn: (req: Request, ctx: any) => Promise<unknown>) {
    return async (req: Request, ctx: any) => {
        try {
            const out = await fn(req, ctx);
            return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
        } catch (e) {
            if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
            if (e instanceof SupabaseError) {
                console.error("[supabase]", e.status, e.code, e.message);
                return NextResponse.json({ error: `Database: ${e.message}` }, { status: e.status >= 500 ? 502 : 400 });
            }
            console.error("[voice api]", e);
            return NextResponse.json({ error: "Unexpected server error" }, { status: 500 });
        }
    };
}

export const voiceWebhook = {
    url: process.env.N8N_VOICE_WEBHOOK_URL,
    secret: process.env.N8N_VOICE_WEBHOOK_SECRET,
};
