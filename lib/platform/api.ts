/**
 * Shared API helpers for every channel (voice, email, WhatsApp, admin, help):
 * the signed-in session, the workspace it belongs to, and consistent JSON errors.
 */
import { cookies } from "next/headers";
import { jwtVerify } from "jose";
import { createHmac } from "crypto";
import { NextResponse } from "next/server";
import { SupabaseError, ensureWorkspace, supabaseConfigured } from "@/lib/supabase/admin";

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

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SessionWorkspace = { email: string; userId: string | null; workspaceId: string; real: boolean };

/**
 * Signed-in user + their workspace. `real` = a Supabase workspace (uuid) that the
 * voice engine and every channel can use. Demo sessions without Supabase get the legacy ws_ id.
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

/**
 * Wraps a route handler with consistent JSON errors.
 *
 * The dashboard's own fetch wrapper (components/platform/network-guard.tsx) sends `x-sp-soft: 1` on voice and
 * workspace calls. For those the error goes out as a normal 200 with the real status in `x-sp-status`, and the
 * wrapper turns it back into the real status for the screen's own code. The screens see exactly what they saw
 * before, and the browser console does not fill with red "Failed to load resource" lines for things like a
 * wrong API key or a KYC that is still pending.
 */
export function handle(fn: (req: Request, ctx: any) => Promise<unknown>) {
    return async (req: Request, ctx: any) => {
        const soft = req.headers.get("x-sp-soft") === "1";
        const fail = (body: Record<string, unknown>, status: number) =>
            soft ? NextResponse.json(body, { status: 200, headers: { "x-sp-status": String(status) } }) : NextResponse.json(body, { status });
        try {
            const out = await fn(req, ctx);
            return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
        } catch (e) {
            if (e instanceof HttpError) return fail({ error: e.message }, e.status);
            if (e instanceof SupabaseError) {
                console.error("[supabase]", e.status, e.code, e.message);
                return fail({ error: `Database: ${e.message}` }, e.status >= 500 ? 502 : 400);
            }
            console.error("[api]", e);
            return fail({ error: "Unexpected server error" }, 500);
        }
    };
}
