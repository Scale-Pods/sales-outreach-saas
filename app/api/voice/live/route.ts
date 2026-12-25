import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { recordingLink } from "@/lib/voice/engine/config";

/** Live view: calls in flight right now, the next calls in the queue, and the latest results. */
export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    const ws = eq(s.workspaceId);
    const [counters, live, next, recent] = await Promise.all([
        db.get<any[]>(`voice_live_counters?workspace_id=${ws}&select=*`),
        db.get<any[]>(
            `voice_call_attempts?workspace_id=${ws}&status=in.(dialing,ringing,in_progress)&select=id,campaign_id,call_no,status,claimed_at,started_at,vapi_call_id,leads(first_name,last_name,phone)&order=claimed_at.asc`,
        ),
        db.get<any[]>(
            `voice_call_attempts?workspace_id=${ws}&status=eq.scheduled&select=id,campaign_id,call_no,scheduled_for,error,leads(first_name,last_name,phone)&order=scheduled_for.asc&limit=10`,
        ),
        db.get<any[]>(
            `voice_calls?workspace_id=${ws}&status=eq.ended&select=call_id,campaign_id,call_no,customer_name,customer_phone,started_at,ended_at,duration_seconds,outcome_status,ended_reason,sentiment,lead_status,note,recording_url,analysis_status,call_reply_track&order=created_at.desc&limit=25`,
        ),
    ]);
    return { counters: counters[0] ?? null, live, next, recent: recent.map((c) => ({ ...c, recording_url: recordingLink(c.recording_url) })) };
});
