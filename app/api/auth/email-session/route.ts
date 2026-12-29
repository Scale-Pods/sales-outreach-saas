import { NextResponse } from "next/server";
import { requireWorkspace } from "@/lib/platform/api";
import { emailSignInConfigured, openSupabaseSessionFor } from "@/lib/platform/supabase-session";
import { sanitizeLocalRedirectPath } from "@/lib/email/url-safety";
import { currentSessionId } from "@/lib/auth/current-session";

/**
 * Opens the email channel's Supabase session for the user who is already signed in to the app
 * (sessions from before the merge, or an expired email session), then returns to ?next=.
 * proxy.ts sends /dashboard/email or /admin* here when the session is missing; lib/email/proxy.ts when it expired.
 * A short "tried" cookie stops a redirect loop if the session still can't be opened.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TRIED = "sp_email_session_tried";

export async function GET(req: Request) {
    const url = new URL(req.url);
    const rawHost = (
        req.headers.get("x-forwarded-host")?.split(",")[0] ||
        req.headers.get("host") ||
        ""
    ).trim();
    const safeHost = /^[a-z0-9.-]+(?::\d+)?$/i.test(rawHost) ? rawHost : "";
    const rawProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const proto =
        rawProto === "http" || rawProto === "https"
            ? rawProto
            : safeHost.startsWith("localhost") || safeHost.startsWith("127.0.0.1")
            ? "http"
            : url.protocol.replace(/:$/, "");
    const requestOrigin = safeHost ? `${proto}://${safeHost}` : url.origin;

    const raw = url.searchParams.get("next") || "/dashboard/email";
    const safe = sanitizeLocalRedirectPath(raw, "/dashboard/email");
    const next =
        safe.startsWith("/dashboard") || safe === "/admin" || safe.startsWith("/admin/")
            ? safe
            : "/dashboard";
    const forEmail =
        next.startsWith("/dashboard/email") || next.startsWith("/dashboard/crm") || next.startsWith("/dashboard/copilot") || next === "/admin" || next.startsWith("/admin/");
    // other dashboard pages work without the email session: go on to them instead of the explanation page
    const fail = (reason: string) => {
        const res = go(forEmail ? `/dashboard/email-setup?reason=${reason}` : next);
        res.cookies.set(TRIED, "1", { path: "/", maxAge: 60, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
        return res;
    };
    const go = (path: string) => NextResponse.redirect(new URL(path, requestOrigin));

    let s;
    try {
        s = await requireWorkspace();
    } catch {
        return go(`/?next=${encodeURIComponent(next)}`); // not signed in to the app at all
    }
    if (!emailSignInConfigured()) return fail("key");
    if (req.headers.get("cookie")?.includes(`${TRIED}=1`) && forEmail) return fail("session");

    const ok = await openSupabaseSessionFor(s.email, s.real ? s.workspaceId : undefined, await currentSessionId());
    if (!ok) return fail("session");
    const res = go(next);
    res.cookies.set(TRIED, "1", { path: "/", maxAge: 20, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
    return res;
}
