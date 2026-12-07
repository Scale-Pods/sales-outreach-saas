import { NextResponse } from "next/server";
import { requireWorkspace } from "@/lib/platform/api";
import { emailSignInConfigured, openSupabaseSessionFor } from "@/lib/platform/supabase-session";

/**
 * Opens the email channel's Supabase session for the user who is already signed in to the app
 * (sessions from before the merge, or an expired email session), then returns to ?next=.
 * proxy.ts sends /dashboard/email here when the session is missing; lib/email/proxy.ts when it expired.
 * A short "tried" cookie stops a redirect loop if the session still can't be opened.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TRIED = "sp_email_session_tried";

export async function GET(req: Request) {
    const url = new URL(req.url);
    const raw = url.searchParams.get("next") || "/dashboard/email";
    const next = raw.startsWith("/dashboard/email") || raw.startsWith("/admin/email") ? raw : "/dashboard/email";
    const go = (path: string) => NextResponse.redirect(new URL(path, url.origin));

    let s;
    try {
        s = await requireWorkspace();
    } catch {
        return go("/"); // not signed in to the app at all
    }
    if (!emailSignInConfigured()) return go("/dashboard/email-setup?reason=key");
    if (req.headers.get("cookie")?.includes(`${TRIED}=1`)) return go("/dashboard/email-setup?reason=session");

    const ok = await openSupabaseSessionFor(s.email, s.real ? s.workspaceId : undefined);
    if (!ok) return go("/dashboard/email-setup?reason=session");
    const res = go(next);
    res.cookies.set(TRIED, "1", { path: "/", maxAge: 20, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
    return res;
}
