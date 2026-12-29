import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getHostOnlyCookieOptions, getWorkspaceCookieName } from "@/lib/email/cookies";
import { linkAuthSession } from "@/lib/auth/sessions";

/**
 * One sign-in for every channel.
 *
 * Voice and the dashboard use our own `auth_token` cookie. The email channel (lib/email, app/api/email)
 * uses Supabase Auth sessions with row-level security. Login therefore also opens a Supabase session
 * (sb-<project>-auth-token cookies, refreshed by lib/email/proxy.ts) and pins the email workspace to the
 * same workspace the voice side uses.
 */
function supabaseKeys() {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
    return url && key ? { url, key } : null;
}

export async function serverClient() {
    const keys = supabaseKeys();
    if (!keys) return null;
    const store = await cookies();
    return createServerClient(keys.url, keys.key, {
        cookies: {
            getAll: () => store.getAll(),
            setAll: (list) =>
                list.forEach(({ name, value, options }) => {
                    const { domain: _omit, ...rest } = options || {};
                    store.set(name, value, { ...rest, path: rest.path || "/", sameSite: "lax", secure: process.env.NODE_ENV === "production" });
                }),
        },
    });
}

export const emailSignInConfigured = () => !!supabaseKeys();

/**
 * Issues a Supabase session for a user who is ALREADY signed in to the app (our auth_token was verified
 * by the caller), using only the server key: admin magic-link token → verify → session. No email is sent.
 */
async function issueSessionTokens(email: string) {
    const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    if (!url || !key) return null;
    const json = { "Content-Type": "application/json" };
    const link = await fetch(`${url}/auth/v1/admin/generate_link`, {
        method: "POST",
        headers: { ...json, apikey: key, Authorization: `Bearer ${key}` },
        body: JSON.stringify({ type: "magiclink", email }),
        cache: "no-store",
    }).then((r) => (r.ok ? r.json() : null));
    const tokenHash = link?.hashed_token ?? link?.properties?.hashed_token;
    if (!tokenHash) return null;
    const session = await fetch(`${url}/auth/v1/verify`, {
        method: "POST",
        headers: { ...json, apikey: key },
        body: JSON.stringify({ type: "magiclink", token_hash: tokenHash }),
        cache: "no-store",
    }).then((r) => (r.ok ? r.json() : null));
    return session?.access_token && session?.refresh_token ? { access_token: String(session.access_token), refresh_token: String(session.refresh_token) } : null;
}

/** Opens the Supabase session for a signed-in user without their password (see issueSessionTokens). */
export async function openSupabaseSessionFor(email: string, workspaceId?: string, appSid?: string | null) {
    try {
        const sb = await serverClient();
        if (!sb) return false;
        const tokens = await issueSessionTokens(email);
        if (!tokens) return false;
        const { error } = await sb.auth.setSession(tokens);
        if (error) {
            console.error("[auth] Supabase session:", error.message);
            return false;
        }
        await linkAuthSession(appSid, tokens.access_token);
        if (workspaceId) (await cookies()).set(getWorkspaceCookieName(), workspaceId, getHostOnlyCookieOptions());
        return true;
    } catch (e) {
        console.error("[auth] Supabase session:", (e as Error).message);
        return false;
    }
}

/** Opens the Supabase session after a successful password check. Best effort: voice works without it. */
export async function startSupabaseSession(email: string, password: string, workspaceId?: string, appSid?: string | null) {
    try {
        const sb = await serverClient();
        if (!sb) {
            console.warn("[auth] SUPABASE_PUBLISHABLE_KEY is not set: the email channel cannot sign in.");
            return false;
        }
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) {
            // e.g. the built-in demo account: the app already verified the user, so issue the session directly
            return openSupabaseSessionFor(email, workspaceId, appSid);
        }
        await linkAuthSession(appSid, data.session?.access_token);
        if (workspaceId) (await cookies()).set(getWorkspaceCookieName(), workspaceId, getHostOnlyCookieOptions());
        return true;
    } catch (e) {
        console.error("[auth] Supabase session:", (e as Error).message);
        return false;
    }
}

/** Ends the Supabase session and removes its cookies. */
export async function endSupabaseSession() {
    try {
        const sb = await serverClient();
        await sb?.auth.signOut({ scope: "local" }); // this device only; other devices have their own buttons
    } catch {
        // cookies are removed below either way
    }
    const store = await cookies();
    for (const c of store.getAll()) {
        if (c.name.startsWith("sb-") || c.name === getWorkspaceCookieName()) store.delete(c.name);
    }
}
