import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { UUID } from "@/lib/platform/api";
import { db, supabaseConfigured } from "@/lib/supabase/admin";
import { SESSION_COOKIE, VISITOR_COOKIE } from "@/lib/analytics/shared";
import { overLimit, sameOrigin, visitorIdentity } from "@/lib/analytics/server";
import { readConsents, saveCookieChoice } from "@/lib/platform/consent";

/** The answer this signed-in user gave before, so another browser or device does not ask again. null = never answered. */
export async function GET(req: Request) {
    const none = NextResponse.json({ analytics: null }, { headers: { "Cache-Control": "no-store" } });
    if (!sameOrigin(req) || !supabaseConfigured()) return none;
    const who = await visitorIdentity().catch(() => null);
    if (!who?.userId || who.developer) return none;
    const saved = (await readConsents(who.userId).catch(() => null))?.cookies;
    return NextResponse.json({ analytics: typeof saved?.analytics === "boolean" ? saved.analytics : null }, { headers: { "Cache-Control": "no-store" } });
}

/** Keeps a record of the cookie choice; refusing analytics also removes the analytics ids. */
export async function POST(req: Request) {
    if (!sameOrigin(req) || overLimit(req)) return new NextResponse(null, { status: 204 });
    const analytics = (await req.json().catch(() => null))?.analytics === true;
    const vid = (await cookies()).get(VISITOR_COOKIE)?.value;
    if (supabaseConfigured()) {
        const who = await visitorIdentity();
        if (!who.developer) {
            await db
                .insert("cookie_consent_log", { analytics, visitor_id: analytics && vid && UUID.test(vid) ? vid : null, user_id: analytics ? who.userId : null })
                .catch(() => undefined);
            if (who.userId) await saveCookieChoice(who.userId, analytics);
        }
    }
    const res = new NextResponse(null, { status: 204 });
    if (!analytics) {
        res.cookies.delete(VISITOR_COOKIE);
        res.cookies.delete(SESSION_COOKIE);
    }
    return res;
}
