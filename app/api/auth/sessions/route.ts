import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SignJWT } from "jose";
import { getJwtSecretKey } from "@/lib/auth/jwt-secret";
import { currentClaims } from "@/lib/auth/current-session";
import { sameOrigin } from "@/lib/auth/same-origin";
import { authSessionIdOf, endAllSessions, endOtherSessions, endSession, linkAuthSession, listSessions, recordSession } from "@/lib/auth/sessions";
import { HttpError, handle } from "@/lib/platform/api";
import { endSupabaseSession, serverClient } from "@/lib/platform/supabase-session";

export const dynamic = "force-dynamic";

async function signedIn() {
    const claims = await currentClaims();
    const userId = typeof claims?.userId === "string" ? claims.userId : null;
    if (!claims || !userId) throw new HttpError(401, "Not signed in");
    return { claims, userId, sid: typeof claims.sid === "string" ? claims.sid : null, email: String(claims.email || "") };
}

/** This person's signed-in devices. */
export const GET = handle(async () => {
    const me = await signedIn();
    const rows = await listSessions(me.userId);
    if (!rows) return { available: false, sessions: [] };
    const sessions = rows.map((r) => ({ ...r, current: r.id === me.sid }));
    return { available: true, sessions, current_listed: sessions.some((s) => s.current) };
});

async function authSessionNow() {
    const sb = await serverClient();
    const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
    return data.session?.access_token ?? null;
}

/** A sign-in from before the device list has no id: give it one, so "all except this one" can keep it. */
async function ensureSessionId(me: Awaited<ReturnType<typeof signedIn>>, request: NextRequest) {
    if (me.sid) return me.sid;
    const sid = crypto.randomUUID();
    const exp = Number(me.claims.exp) || Math.floor(Date.now() / 1000) + 3600;
    const seconds = Math.max(60, exp - Math.floor(Date.now() / 1000));
    const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || request.headers.get("x-real-ip");
    await recordSession({ sid, userId: me.userId, email: me.email, seconds, userAgent: request.headers.get("user-agent"), ip });
    await linkAuthSession(sid, await authSessionNow());
    const token = await new SignJWT({ ...me.claims, sid }).setProtectedHeader({ alg: "HS256" }).setExpirationTime(exp).sign(getJwtSecretKey());
    (await cookies()).set("auth_token", token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: seconds, path: "/" });
    return sid;
}

async function leaveThisDevice() {
    await endSupabaseSession().catch(() => undefined);
    (await cookies()).delete("auth_token");
}

/** POST { action: "one", id } | { action: "others" } | { action: "all" } */
export const POST = handle(async (req) => {
    const request = req as NextRequest;
    if (!sameOrigin(request)) throw new HttpError(403, "This request did not come from the app.");
    const me = await signedIn();
    const body = (await request.json().catch(() => ({}))) as { action?: string; id?: string };
    if ((await listSessions(me.userId)) === null) throw new HttpError(503, "Signing out single devices isn't set up yet.");

    if (body.action === "one") {
        const id = String(body.id || "");
        if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Pick a device.");
        await endSession(me.userId, id);
        if (id === me.sid) await leaveThisDevice();
        return { ok: true, signedOutHere: id === me.sid };
    }
    if (body.action === "others") {
        const sid = await ensureSessionId(me, request);
        await endOtherSessions(me.userId, { sid, authSessionId: authSessionIdOf(await authSessionNow()) }, me.email);
        return { ok: true, signedOutHere: false };
    }
    if (body.action === "all") {
        await endAllSessions(me.userId, me.email);
        await leaveThisDevice();
        return NextResponse.json({ ok: true, signedOutHere: true });
    }
    throw new HttpError(400, "Unknown action.");
});
