import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { UUID } from "@/lib/platform/api";
import { db, supabaseConfigured } from "@/lib/supabase/admin";
import { SESSION_COOKIE, VISITOR_COOKIE } from "@/lib/analytics/shared";
import { overLimit, sameOrigin, visitorIdentity } from "@/lib/analytics/server";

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
        }
    }
    const res = new NextResponse(null, { status: 204 });
    if (!analytics) {
        res.cookies.delete(VISITOR_COOKIE);
        res.cookies.delete(SESSION_COOKIE);
    }
    return res;
}
