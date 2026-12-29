import { HttpError, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";

/**
 * Signed-in workspace member; with `admin`, only the owner or an admin (same rule as connecting an inbox).
 * A ScalePods developer who entered the workspace counts as an admin, as on the e-mail pages.
 */
export async function requireWhatsAppAccess(opts: { admin?: boolean } = {}) {
    const s = await requireRealWorkspace();
    if (!opts.admin || s.developer) return s;
    const [ws] = await db.get<{ owner_id: string }[]>(`workspaces?id=${eq(s.workspaceId)}&select=owner_id&limit=1`);
    if (ws?.owner_id === s.userId) return s;
    const [m] = await db.get<{ role: string }[]>(`workspace_members?workspace_id=${eq(s.workspaceId)}&user_id=${eq(s.userId)}&select=role&limit=1`);
    if (m?.role === "owner" || m?.role === "admin") return s;
    throw new HttpError(403, "Only the workspace owner or an admin can change the WhatsApp connection.");
}
