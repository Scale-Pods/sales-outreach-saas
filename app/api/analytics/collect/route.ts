import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomUUID } from "crypto";
import { UUID } from "@/lib/platform/api";
import { db, supabaseConfigured } from "@/lib/supabase/admin";
import { CONSENT_COOKIE, RETENTION_DAYS, SESSION_COOKIE, VISITOR_COOKIE, cleanLabel, cleanPath } from "@/lib/analytics/shared";
import { overLimit, sameOrigin, visitorIdentity } from "@/lib/analytics/server";

const TYPES = new Set(["pageview", "click", "rage", "leave"]);
const DEVICES = new Set(["desktop", "tablet", "mobile"]);
const int = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : null);
const nothing = () => new NextResponse(null, { status: 204 });

/** Takes a batch of events from the tracker. Always answers quietly: analytics must never disturb a page. */
export async function POST(req: Request) {
    const jar = await cookies();
    // the server checks the choice too: nothing before an answer, and nothing identifying after "necessary only"
    const choice = jar.get(CONSENT_COOKIE)?.value;
    const full = choice === "v2a1";
    if ((!full && choice !== "v2a0") || !supabaseConfigured() || !sameOrigin(req) || overLimit(req)) return nothing();
    const text = await req.text();
    if (text.length > 40_000) return nothing();
    let body: any;
    try {
        body = JSON.parse(text);
    } catch {
        return nothing();
    }
    const who = await visitorIdentity();
    if (who.developer || !Array.isArray(body?.events)) return nothing();

    const known = (name: string) => {
        const v = jar.get(name)?.value;
        return v && UUID.test(v) ? v : null;
    };
    const visitor = full ? (known(VISITOR_COOKIE) ?? randomUUID()) : null;
    // without permission the visit id lives only in the open tab's memory
    const session = full ? (known(SESSION_COOKIE) ?? randomUUID()) : typeof body.tab === "string" && UUID.test(body.tab) ? body.tab : randomUUID();
    const device = DEVICES.has(body.device) ? body.device : "desktop";
    const vw = int(body.vw, 10_000);
    const vh = int(body.vh, 10_000);
    const now = Date.now();

    const rows = body.events.slice(0, 50).flatMap((e: any) => {
        if (!e || !TYPES.has(e.type) || typeof e.path !== "string") return [];
        const path = cleanPath(e.path);
        if (path === "/admin" || path.startsWith("/admin/")) return [];
        return [{
            created_at: new Date(now - (int(e.ago, 600_000) ?? 0)).toISOString(),
            visitor_id: visitor,
            session_id: session,
            user_id: full ? who.userId : null,
            workspace_id: full ? who.workspaceId : null,
            type: e.type,
            path,
            referrer: typeof e.referrer === "string" && /^[a-z0-9.-]{1,80}$/i.test(e.referrer) ? e.referrer.toLowerCase() : null,
            device,
            vw,
            vh,
            x: int(e.x, 1000),
            y: int(e.y, 200_000),
            page_h: int(e.pageH, 200_000),
            element: typeof e.element === "string" ? cleanLabel(e.element) || null : null,
            interactive: typeof e.interactive === "boolean" ? e.interactive : null,
            duration_ms: int(e.duration, 3_600_000),
            scroll_pct: int(e.scroll, 100),
        }];
    });

    if (rows.length) await db.insert("analytics_events", rows).catch((err) => console.error("[analytics]", (err as Error).message));
    if (Math.random() < 0.002) await db.rpc("analytics_purge", { p_days: RETENTION_DAYS }).catch(() => undefined);

    const res = nothing();
    if (!visitor) return res;
    const base = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/" };
    res.cookies.set(VISITOR_COOKIE, visitor, { ...base, maxAge: 180 * 86_400 });
    res.cookies.set(SESSION_COOKIE, session, { ...base, maxAge: 30 * 60 });
    return res;
}
