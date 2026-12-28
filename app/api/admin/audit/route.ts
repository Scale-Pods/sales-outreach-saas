import { rangeFilter, readRange } from "@/lib/date-range";
import { handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";

/** Latest audit_logs rows across the platform (?workspace=<id> for one workspace, ?admin=1 for developer actions only). */
export const GET = handle(async (req) => {
    await requirePortalAdmin();
    const u = new URL(req.url);
    const ws = u.searchParams.get("workspace");
    const filters = [ws ? `workspace_id=${eq(ws)}` : "", u.searchParams.get("admin") === "1" ? "action=like.admin.*" : ""].filter(Boolean).join("&");
    const [rows, workspaces] = await Promise.all([
        db.get<any[]>(`audit_logs?${filters ? filters + "&" : ""}select=id,workspace_id,actor_email,action,resource_type,resource_id,metadata,created_at&order=created_at.desc&limit=300${rangeFilter("created_at", readRange(u.searchParams))}`).catch(() => []),
        db.get<{ id: string; name: string }[]>("workspaces?select=id,name&limit=2000").catch(() => []),
    ]);
    const name = new Map(workspaces.map((w) => [w.id, w.name]));
    return { rows: rows.map((r) => ({ ...r, workspace: name.get(r.workspace_id) ?? "—" })) };
});
