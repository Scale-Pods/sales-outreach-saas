import { SignJWT } from "jose";
import { getAuthSecret } from "@/lib/demo-auth";

/** The app's own session cookie. workspaceId is the Supabase workspaces.id the voice scheduler uses. */
export async function appSessionCookie(p: { userId: string; email: string; name: string; workspaceId?: string }) {
    const value = await new SignJWT({ userId: p.userId, email: p.email, name: p.name, ...(p.workspaceId ? { workspaceId: p.workspaceId } : {}) })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt()
        .setExpirationTime("8h")
        .sign(getAuthSecret());
    return { name: "auth_token", value, options: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, maxAge: 8 * 60 * 60, path: "/" } };
}
