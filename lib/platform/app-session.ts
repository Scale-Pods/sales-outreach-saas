import { SignJWT } from "jose";
import { getAuthSecret } from "@/lib/demo-auth";
import { recordSession } from "@/lib/auth/sessions";

const HOURS = 60 * 60;
/** Without "keep me signed in" the session lasts a working day; with it, 30 days. */
export const SESSION_SECONDS = 8 * HOURS;
export const REMEMBER_SECONDS = 30 * 24 * HOURS;

/** The app's own session cookie. workspaceId is the Supabase workspaces.id the voice scheduler uses. */
export async function appSessionCookie(p: { userId: string; email: string; name: string; workspaceId?: string; remember?: boolean; userAgent?: string | null; ip?: string | null }) {
    const seconds = p.remember ? REMEMBER_SECONDS : SESSION_SECONDS;
    const sid = crypto.randomUUID();
    await recordSession({ sid, userId: p.userId, email: p.email, seconds, userAgent: p.userAgent, ip: p.ip });
    const value = await new SignJWT({ userId: p.userId, email: p.email, name: p.name, sid, ...(p.workspaceId ? { workspaceId: p.workspaceId } : {}) })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt()
        .setExpirationTime(`${seconds}s`)
        .sign(getAuthSecret());
    return { sid, name: "auth_token", value, options: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, maxAge: seconds, path: "/" } };
}
