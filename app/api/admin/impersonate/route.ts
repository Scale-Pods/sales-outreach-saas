import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requirePlatformAdmin, setAdminSession } from "@/lib/admin/server";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";

/** POST { workspaceId } — open the app as that workspace (all pages show its data). */
export const POST = handle(async (req) => {
    const admin = await requirePortalAdmin();
    const { workspaceId } = (await req.json().catch(() => ({}))) as { workspaceId?: string };
    const w = workspaceId ? (await db.get<{ id: string; name: string }[]>(`workspaces?id=${eq(workspaceId)}&select=id,name`))[0] : null;
    if (!w) throw new HttpError(404, "Workspace not found");
    await setAdminSession(admin, { workspaceId: w.id, name: w.name });
    await db
        .insert("audit_logs", { workspace_id: w.id, actor_user_id: admin.userId || null, actor_email: admin.email, action: "admin.view_as", resource_type: "workspace", resource_id: w.id, metadata: {} })
        .catch(() => {});
    return { ok: true, viewingAs: w.name };
});

/** DELETE — back to the admin's own workspace. */
export const DELETE = handle(async () => {
    const admin = await requirePlatformAdmin();
    await setAdminSession(admin, null);
    return { ok: true };
});
