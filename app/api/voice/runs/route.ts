import { rangeFilter, readRange } from "@/lib/date-range";
import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";

/** Every automation run for this workspace, written by the n8n workflows (voice_workflow_runs). */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const sp = new URL(req.url).searchParams;
    const wf = sp.get("workflow");
    const callId = sp.get("call_id");
    const filter = `workspace_id=${eq(s.workspaceId)}${wf && /^[a-z_]+$/.test(wf) ? `&workflow=eq.${wf}` : ""}${callId ? `&call_id=${eq(callId)}` : rangeFilter("created_at", readRange(sp))}`;
    try {
        const runs = await db.get<any[]>(`voice_workflow_runs?${filter}&select=id,workflow,event,status,call_id,campaign_id,summary,details,created_at&order=created_at.desc&limit=500`);
        return { configured: true, runs };
    } catch (e) {
        if (e instanceof SupabaseError && (e.status === 404 || e.code === "PGRST205")) return { configured: false, runs: [] };
        throw e;
    }
});
