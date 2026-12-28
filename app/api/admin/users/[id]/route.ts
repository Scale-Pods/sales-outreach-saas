import { HttpError, handle } from "@/lib/platform/api";
import { auth, db, eq } from "@/lib/supabase/admin";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";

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
