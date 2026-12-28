/**
 * Signed-in devices. Each sign-in gets a session id (the `sid` claim of the auth_token cookie) and a row
 * in app_sessions, so one device, all others or all of them can be signed out.
 * Database script: supabase/migrations/shared/20270125_app_sessions.sql. Until it has run, sign-in works
 * as before and the sign-out screen says the list isn't available.
 */
import { jwtVerify } from "jose";
import { getJwtSecretKey } from "@/lib/auth/jwt-secret";
import { db, eq, supabaseConfigured } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);

const CHECK_CACHE_MS = 20_000;
const CHECK_TIMEOUT_MS = 3_000;
const checks = new Map<string, { ok: boolean; until: number }>();
export const forgetSessionChecks = () => checks.clear();

/**
 * False only when this sign-in has been signed out. If the question can't be asked (script not run yet,
 * database unreachable) people stay signed in: every page needs the database for its data anyway.
 */
export async function sessionAllowed(claims: Record<string, unknown>): Promise<boolean> {
    const userId = uuid(claims.userId);
    if (!userId || !supabaseConfigured()) return true;
    const sid = uuid(claims.sid);
    const issued = Number(claims.iat) || 0;
    const key = `${userId}:${sid ?? issued}`;
    const hit = checks.get(key);
    if (hit && hit.until > Date.now()) return hit.ok;
    let ok: boolean;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const answer = await Promise.race([
            db.rpc<boolean>("app_session_ok", { p_user: userId, p_session: sid, p_issued: issued }),
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error("slow")), CHECK_TIMEOUT_MS);
            }),
        ]);
        ok = answer !== false;
    } catch {
        return true;
    } finally {
        clearTimeout(timer);
    }
    if (checks.size > 5000) checks.clear();
    checks.set(key, { ok, until: Date.now() + CHECK_CACHE_MS });
    return ok;
}

/** True for a genuine app cookie whose sign-in has since been signed out (not for expired or forged ones). */
export async function isSignedOutToken(token: string | null | undefined): Promise<boolean> {
    if (!token) return false;
    try {
        const { payload } = await jwtVerify(token, getJwtSecretKey());
        return !(await sessionAllowed(payload as Record<string, unknown>));
    } catch {
        return false;
    }
}

/** The Supabase Auth session id inside one of its access tokens. */
export function authSessionIdOf(accessToken: string | null | undefined): string | null {
    try {
        const part = String(accessToken || "").split(".")[1];
        return uuid(JSON.parse(Buffer.from(part, "base64url").toString("utf8")).session_id);
    } catch {
        return null;
    }
}

/** Records a new sign-in. Never stops the sign-in itself. */
export async function recordSession(s: { sid: string; userId: string; email: string; seconds: number; userAgent?: string | null; ip?: string | null }) {
    if (!uuid(s.userId) || !supabaseConfigured()) return;
    await db
        .insert("app_sessions", {
            id: s.sid,
            user_id: s.userId,
            email: s.email,
            // the app's clock, the same one the sign-out moments are written with
            created_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + s.seconds * 1000).toISOString(),
            user_agent: s.userAgent?.slice(0, 300) || null,
            ip: s.ip?.slice(0, 64) || null,
        })
        .catch(() => undefined);
}

/** Remembers which Supabase Auth session belongs to a sign-in, so both end together. */
export async function linkAuthSession(sid: string | null | undefined, accessToken: string | null | undefined) {
    const id = uuid(sid);
    const authId = authSessionIdOf(accessToken);
    if (!id || !authId || !supabaseConfigured()) return;
    try {
        const [row] = await db.get<{ auth_session_ids: string[] }[]>(`app_sessions?id=${eq(id)}&select=auth_session_ids`);
        if (!row || row.auth_session_ids.includes(authId)) return;
        await db.update(`app_sessions?id=${eq(id)}`, { auth_session_ids: [...row.auth_session_ids, authId].slice(-20) });
    } catch {
        // not recorded: signing out "all" still ends it
    }
}

export type SessionRow = { id: string; created_at: string; last_seen_at: string; user_agent: string | null; ip: string | null };

/** Live sign-ins of one person, or null when the database script hasn't run. */
export async function listSessions(userId: string): Promise<SessionRow[] | null> {
    try {
        return await db.get<SessionRow[]>(
            `app_sessions?user_id=${eq(userId)}&revoked_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=id,created_at,last_seen_at,user_agent,ip&order=last_seen_at.desc&limit=100`,
        );
    } catch {
        return null;
    }
}

const endAuth = (args: { p_user: string | null; p_only?: string[]; p_keep?: string[]; p_everyone?: boolean }) => db.rpc("end_auth_sessions", args);
const revoke = (filter: string) => db.update(`app_sessions?${filter}&revoked_at=is.null`, { revoked_at: new Date().toISOString() });
const cutoff = (subject: string, keep: string | null, by: string) =>
    db.insert("app_session_cutoffs", { subject, not_before: new Date().toISOString(), keep_session: keep, set_by: by }, { upsert: "subject" });

async function authIdsOf(sid: string): Promise<string[]> {
    const [row] = await db.get<{ auth_session_ids: string[] }[]>(`app_sessions?id=${eq(sid)}&select=auth_session_ids`);
    return row?.auth_session_ids ?? [];
}

/** Signs out one device. */
export async function endSession(userId: string, sid: string) {
    const ids = await authIdsOf(sid);
    await revoke(`user_id=${eq(userId)}&id=${eq(sid)}`);
    if (ids.length) await endAuth({ p_user: userId, p_only: ids });
    forgetSessionChecks();
}

/** Signs out every device of one person except `keep`. */
export async function endOtherSessions(userId: string, keep: { sid: string; authSessionId?: string | null }, by: string) {
    const ids = await authIdsOf(keep.sid);
    if (keep.authSessionId) ids.push(keep.authSessionId);
    await cutoff(userId, keep.sid, by);
    await revoke(`user_id=${eq(userId)}&id=neq.${encodeURIComponent(keep.sid)}`);
    // if this device's Auth session isn't known it ends too, and the app cookie re-opens it by itself
    await endAuth({ p_user: userId, p_keep: ids });
    forgetSessionChecks();
}

/** Signs one person out everywhere. */
export async function endAllSessions(userId: string, by: string) {
    await cutoff(userId, null, by);
    await revoke(`user_id=${eq(userId)}`);
    await endAuth({ p_user: userId });
    forgetSessionChecks();
}

/** Developer portal: signs everyone out, optionally keeping the admin's own device. */
export async function endEveryone(keep: { sid: string; authSessionId?: string | null } | null, by: string) {
    const ids = keep ? await authIdsOf(keep.sid) : [];
    if (keep?.authSessionId) ids.push(keep.authSessionId);
    await cutoff("all", keep?.sid ?? null, by);
    await revoke(keep ? `id=neq.${encodeURIComponent(keep.sid)}` : `user_id=not.is.null`);
    await endAuth({ p_user: null, p_everyone: true, ...(keep ? { p_keep: ids } : {}) });
    forgetSessionChecks();
}
