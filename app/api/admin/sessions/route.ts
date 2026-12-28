import { HttpError, handle } from "@/lib/platform/api";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";
import { logSignOut } from "@/lib/admin/sign-out-log";
import { currentSessionId } from "@/lib/auth/current-session";
import { authSessionIdOf, endEveryone } from "@/lib/auth/sessions";
import { serverClient } from "@/lib/platform/supabase-session";

export const dynamic = "force-dynamic";

/** POST { keep_me: boolean } signs every login out, with or without the admin's own device. */
export const POST = handle(async (req) => {
    const admin = await requirePortalAdmin();
    const { keep_me } = (await req.json().catch(() => ({}))) as { keep_me?: boolean };
    let keep: { sid: string; authSessionId: string | null } | null = null;
    if (keep_me !== false) {
        const sid = await currentSessionId();
        if (!sid) throw new HttpError(409, "Sign out and back in once, then try again, so this device can be kept.");
        const sb = await serverClient();
        const session = (await sb?.auth.getSession())?.data.session;
        keep = { sid, authSessionId: authSessionIdOf(session?.access_token) };
    }
    await endEveryone(keep, admin.email).catch(() => {
        throw new HttpError(503, "Could not sign people out. The sessions database script may not have run yet.");
    });
    await logSignOut(admin, "admin.sessions.sign_out_everyone", { kept_admin: !!keep });
    return { ok: true, message: keep ? "Signed out everyone except this device" : "Signed out everyone" };
});
