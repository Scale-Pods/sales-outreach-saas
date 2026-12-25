import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { resetWorkspace } from "@/lib/platform/reset";
import { readInput } from '@/lib/validation/input';

/**
 * POST { confirm: "ERASE EVERYTHING" } — erases all data and keys of the workspace, so the account
 * starts fresh. Only the workspace owner can do it; the plan and billing history stay.
 */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const w = (await db.get<{ id: string; name: string; owner_id: string | null }[]>(`workspaces?id=${eq(s.workspaceId)}&select=id,name,owner_id`))[0];
    if (!w) throw new HttpError(404, "Workspace not found");
    if (w.owner_id !== s.userId) throw new HttpError(403, "Only the workspace owner can erase it.");
    const body = (await readInput(req, {})) as { confirm?: string; providers?: boolean };
    if (String(body.confirm ?? "").trim() !== "ERASE EVERYTHING") throw new HttpError(400, "Type ERASE EVERYTHING to confirm.");
    const r = await resetWorkspace(w.id, { providers: body.providers === true, who: { userId: s.userId, email: s.email } });
    await db.insert("audit_logs", { workspace_id: w.id, actor_email: s.email, action: body.providers === true ? "workspace.reset_with_providers" : "workspace.reset", resource_type: "workspace", resource_id: w.id }).catch(() => undefined);
    return { ok: true, ...r };
});
