import { handle, requireWorkspace } from "@/lib/platform/api";
import { db, eq, supabaseConfigured } from "@/lib/supabase/admin";
import { recordingLink } from "@/lib/voice/engine/config";

/** Call results (sentiment, note, recording …) written by the n8n workflows, for the signed-in workspace. */
export const GET = handle(async () => {
    const s = await requireWorkspace();
    if (!supabaseConfigured()) return { configured: false, analyses: [] };
    if (!s.real) return { configured: true, analyses: [], error: "Sign out and sign in again to load your workspace." };
    const analyses = await db.get<any[]>(
        `voice_call_analyses?workspace_id=${eq(s.workspaceId)}&order=started_at.desc.nullslast&limit=200&select=call_id,assistant_id,customer_phone,customer_name,started_at,duration_seconds,is_voicemail,call_outcome,lead_status,sentiment,is_positive,note,next_action,appointment_time,interest_score,analysis_error,analyzed_at,outcome_status,recording_url,campaign_id,call_no`,
    );
    return { configured: true, analyses: analyses.map((a) => ({ ...a, recording_url: recordingLink(a.recording_url) })) };
});
