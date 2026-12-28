/**
 * Platform (developer) admin: sees and manages every workspace from the app.
 * Who is an admin: the emails in PLATFORM_ADMIN_EMAILS (comma-separated), default info@scalepods.co.
 * The check runs on every admin request against the signed session cookie.
 */
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { HttpError } from "@/lib/platform/api";
import { getAuthSecret } from "@/lib/demo-auth";
import { sessionAllowed } from "@/lib/auth/sessions";
import { supabaseConfigured } from "@/lib/supabase/admin";

export const adminEmails = () =>
    (process.env.PLATFORM_ADMIN_EMAILS || "info@scalepods.co")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);

export const isPlatformAdmin = (email?: string | null) => !!email && adminEmails().includes(email.toLowerCase());

export type AdminSession = {
    email: string;
    name: string;
    userId: string;
    workspaceId: string | null; // workspace currently open (the impersonated one while "viewing as")
    homeWorkspaceId: string | null; // the admin's own workspace
    viewingAs: string | null; // name of the workspace being viewed, null = own
};

/** Verified session claims, or null. */
export async function payload(): Promise<Record<string, unknown> | null> {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) return null;
    try {
        const claims = (await jwtVerify(token, getAuthSecret())).payload as Record<string, unknown>;
        return (await sessionAllowed(claims)) ? claims : null;
    } catch {
        return null;
    }
}

/** Session info for the UI (never throws). */
export async function adminStatus() {
    const p = await payload();
    const email = String(p?.email || "");
    return {
        admin: isPlatformAdmin(email),
        viewingAs: typeof p?.viewingAs === "string" ? p.viewingAs : null,
        workspaceId: typeof p?.workspaceId === "string" ? p.workspaceId : null,
    };
}

export async function requirePlatformAdmin(): Promise<AdminSession> {
    const p = await payload();
    if (!p) throw new HttpError(401, "Not signed in");
    const email = String(p.email || "");
    if (!isPlatformAdmin(email)) throw new HttpError(403, "Developer admins only");
    if (!supabaseConfigured()) throw new HttpError(503, "Supabase is not configured on the server.");
    return {
        email,
        name: String(p.name || email),
        userId: String(p.userId || ""),
        workspaceId: typeof p.workspaceId === "string" ? p.workspaceId : null,
        homeWorkspaceId: typeof p.homeWorkspaceId === "string" ? p.homeWorkspaceId : typeof p.workspaceId === "string" ? p.workspaceId : null,
        viewingAs: typeof p.viewingAs === "string" ? p.viewingAs : null,
    };
}

/** Re-issues the admin's session cookie, optionally pointing it at another workspace ("view as"). */
export async function setAdminSession(s: AdminSession, target: { workspaceId: string; name: string } | null) {
    const home = s.homeWorkspaceId;
    const sid = (await payload())?.sid;
    const claims: Record<string, unknown> = { userId: s.userId, email: s.email, name: s.name, ...(typeof sid === "string" ? { sid } : {}) };
    if (target && target.workspaceId !== home) {
        claims.workspaceId = target.workspaceId;
        claims.homeWorkspaceId = home;
        claims.viewingAs = target.name;
    } else if (home) {
        claims.workspaceId = home;
    }
    const token = await new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("8h").sign(getAuthSecret());
    (await cookies()).set("auth_token", token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 8 * 60 * 60, path: "/" });
}

/** "sk_live_abcd…wxyz" style masking for secret-looking fields. */
export function maskSecrets(obj: Record<string, unknown> | null | undefined) {
    if (!obj) return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
        const s = typeof v === "string" ? v : JSON.stringify(v);
        out[k] = /key|token|secret|password|auth/i.test(k) && s ? mask(s) : v;
    }
    return out;
}
export const mask = (s: string) => (s.length <= 10 ? "••••" : `${s.slice(0, 4)}••••${s.slice(-4)}`);

/** Writes one row to audit_logs for something a developer admin did in a client's workspace. Never throws. */
export async function auditAdmin(
    admin: Pick<AdminSession, "userId" | "email">,
    workspaceId: string,
    action: string,
    resource: { type?: string; id?: string | null; metadata?: Record<string, unknown> } = {},
) {
    const { db } = await import("@/lib/supabase/admin");
    await db
        .insert("audit_logs", {
            workspace_id: workspaceId,
            actor_user_id: admin.userId || null,
            actor_email: admin.email,
            action,
            resource_type: resource.type ?? null,
            resource_id: resource.id ?? null,
            metadata: resource.metadata ?? {},
        })
        .catch(() => undefined);
}
