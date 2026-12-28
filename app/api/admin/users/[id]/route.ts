import { HttpError, handle } from "@/lib/platform/api";
import { auth, db, eq } from "@/lib/supabase/admin";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";
import { endAllSessions } from "@/lib/auth/sessions";
import { logSignOut } from "@/lib/admin/sign-out-log";

type Ctx = { params: Promise<{ id: string }> };

/** Deletes a login (their workspace stays — delete it separately if needed). */
export const DELETE = handle(async (_req, ctx: Ctx) => {
    const admin = await requirePortalAdmin();
    const id = (await ctx.params).id;
    if (id === admin.userId) throw new HttpError(400, "You can't delete your own login.");
    await db.remove(`workspace_members?user_id=${eq(id)}`).catch(() => {});
    await auth.deleteUser(id);
    return { ok: true };
});

/** Signs one login out on every device. */
export const POST = handle(async (_req, ctx: Ctx) => {
    const admin = await requirePortalAdmin();
    const id = (await ctx.params).id;
    if (id === admin.userId) throw new HttpError(400, "Use your own device list to sign yourself out.");
    await endAllSessions(id, admin.email).catch(() => {
        throw new HttpError(503, "Could not sign them out. The sessions database script may not have run yet.");
    });
    await logSignOut(admin, "admin.sessions.sign_out_user", { user_id: id });
    return { ok: true, message: "Signed out on every device" };
});
