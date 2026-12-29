/**
 * Shared API helpers for every channel (voice, email, WhatsApp, admin, help):
 * the signed-in session, the workspace it belongs to, and consistent JSON errors.
 */
import { cookies } from "next/headers";
import { jwtVerify } from "jose";
import { createHmac } from "crypto";
import { NextResponse } from "next/server";
import { SupabaseError, db, ensureWorkspace, eq, supabaseConfigured } from "@/lib/supabase/admin";
import { getJwtSecretKey, getJwtSecretString } from '@/lib/auth/jwt-secret';
import { sessionAllowed } from '@/lib/auth/sessions';
import { refusedCrossSite } from '@/lib/auth/same-origin';

const SIGNED_OUT = "You were signed out. Sign in again.";


export class HttpError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }
}

/** Signed-in user's email, or throws 401. */
export async function requireSession(): Promise<string> {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) throw new HttpError(401, "Not signed in");
    let payload: Record<string, unknown>;
    try {
        payload = (await jwtVerify(token, getJwtSecretKey())).payload as Record<string, unknown>;
    } catch {
        throw new HttpError(401, "Session expired — sign in again");
    }
    if (!(await sessionAllowed(payload))) throw new HttpError(401, SIGNED_OUT);
    return String(payload.email || payload.sub || "unknown");
}

/** Legacy tenant id for demo mode without Supabase (HMAC of the login). */
export function workspaceIdFor(email: string) {
    return "ws_" + createHmac("sha256", getJwtSecretString()).update(email.trim().toLowerCase()).digest("hex").slice(0, 24);
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isDeveloperEmail = (email: string) =>
    (process.env.PLATFORM_ADMIN_EMAILS || "info@scalepods.co")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
        .includes(email.toLowerCase());

/** Kept for a few seconds so one screen's many calls don't each ask. */
const memberships = new Map<string, number>();
const MEMBERSHIP_CACHE_MS = 15_000;

async function belongsTo(userId: string, workspaceId: string): Promise<boolean> {
    const key = `${userId}:${workspaceId}`;
    if ((memberships.get(key) ?? 0) > Date.now()) return true;
    const [members, owned] = await Promise.all([
        db.get<unknown[]>(`workspace_members?workspace_id=${eq(workspaceId)}&user_id=${eq(userId)}&select=user_id&limit=1`),
        db.get<unknown[]>(`workspaces?id=${eq(workspaceId)}&owner_id=${eq(userId)}&select=id&limit=1`),
    ]);
    const yes = members.length > 0 || owned.length > 0;
    if (yes) {
        if (memberships.size > 5000) memberships.clear();
        memberships.set(key, Date.now() + MEMBERSHIP_CACHE_MS);
    }
    return yes;
}

export type SessionWorkspace = {
    email: string;
    userId: string | null;
    workspaceId: string;
    real: boolean;
    /** a ScalePods developer inside a client's workspace ("Enter workspace"): acts there as an admin */
    developer?: boolean;
};

/**
 * Signed-in user + their workspace. `real` = a Supabase workspace (uuid) that the
 * voice engine and every channel can use. Demo sessions without Supabase get the legacy ws_ id.
 */
export async function requireWorkspace(): Promise<SessionWorkspace> {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) throw new HttpError(401, "Not signed in");
    let payload: Record<string, unknown>;
    try {
        payload = (await jwtVerify(token, getJwtSecretKey())).payload as Record<string, unknown>;
    } catch {
        throw new HttpError(401, "Session expired — sign in again");
    }
    if (!(await sessionAllowed(payload))) throw new HttpError(401, SIGNED_OUT);
    const email = String(payload.email || "");
    const userId = typeof payload.userId === "string" && UUID.test(payload.userId) ? payload.userId : null;
    if (typeof payload.workspaceId === "string" && UUID.test(payload.workspaceId)) {
        // The cookie lasts up to 30 days, so check the person still belongs to the workspace it names.
        // A developer inside a client's workspace ("Enter workspace") is not a member of it.
        const developer = typeof payload.viewingAs === "string" && isDeveloperEmail(email);
        if (developer || !userId || !supabaseConfigured() || (await belongsTo(userId, payload.workspaceId))) {
            return { email, userId, workspaceId: payload.workspaceId, real: true, ...(developer ? { developer } : {}) };
        }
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
 * A developer inside a client's workspace: each change they make is written to that workspace's activity
 * log with their e-mail. The e-mail pages already do this from their own sign-in; this covers the rest.
 */
async function logDeveloperWrite(req: Request) {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method || "GET")) return;
    // the portal's own APIs write their own, more detailed rows
    if (new URL(req.url, "http://app").pathname.startsWith("/api/admin/")) return;
    try {
        const { readDeveloperView, logDeveloperChange } = await import("@/lib/email/developer-view");
        const view = await readDeveloperView(req);
        if (view) await logDeveloperChange(view, req);
    } catch {
        // the change itself already went through; the log is best effort
    }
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
        if (refusedCrossSite(req)) return fail({ error: "This request did not come from the app." }, 403);
        try {
            const out = await fn(req, ctx);
            if (!(out instanceof Response) || out.ok) await logDeveloperWrite(req);
            return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
        } catch (e) {
            if (e instanceof HttpError) return fail({ error: e.message }, e.status);
            if (e instanceof SupabaseError) {
                console.error("[supabase]", e.status, e.code, e.message);
                // email and WhatsApp screens never show the database's own words
                const quiet = /^\/api\/(email|whatsapp)\//.test(new URL(req.url, "http://app").pathname);
                return fail({ error: quiet ? "Something went wrong saving or loading this. Please try again." : `Database: ${e.message}` }, e.status >= 500 ? 502 : 400);
            }
            console.error("[api]", e);
            return fail({ error: "Unexpected server error" }, 500);
        }
    };
}
