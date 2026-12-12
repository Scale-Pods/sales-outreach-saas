import { rangeFilter, readRange } from "@/lib/date-range";
import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";

const enc = encodeURIComponent;

/**
 * Call logs for the workspace (campaign calls + test calls) from the voice_call_log view.
 * Filters: campaign, agent (assistant id), sentiment, outcome, source, replyTrack, from, to, q.
 */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const q = new URL(req.url).searchParams;
    const f: string[] = [`workspace_id=${eq(s.workspaceId)}`];
    const ors: string[] = [];
    if (q.get("campaign")) f.push(q.get("campaign") === "none" ? "campaign_id=is.null" : `campaign_id=${eq(q.get("campaign")!)}`);
    if (q.get("agent")) f.push(`assistant_id=${eq(q.get("agent")!)}`);
    if (q.get("sentiment")) f.push(`sentiment=${eq(q.get("sentiment")!)}`);
    if (q.get("outcome")) {
        const o = q.get("outcome")!;
        if (o === "connected") f.push("outcome_status=eq.completed", "is_voicemail=not.is.true", "sentiment=not.in.(voicemail,no_answer,ai_screener)");
        else ors.push(`or(attempt_outcome.eq.${enc(o)},outcome_status.eq.${enc(o)},sentiment.eq.${enc(o)})`);
    }
    if (q.get("source")) f.push(`source=${eq(q.get("source")!)}`);
    if (q.get("replyTrack") === "1") f.push("call_reply_track=is.true");
    const dates = rangeFilter("started_at", readRange(q)).slice(1);
    if (dates) f.push(dates);
    const term = (q.get("q") || "").replace(/[(),*%]/g, " ").trim();
    if (term) ors.push(`or(lead_name.ilike.*${enc(term)}*,phone.ilike.*${enc(term)}*,lead_company.ilike.*${enc(term)}*,note.ilike.*${enc(term)}*)`);
    if (ors.length) f.push(`and=(${ors.join(",")})`);
    const limit = Math.min(200, Math.max(10, Number(q.get("limit") || 50)));
    const offset = Math.max(0, Number(q.get("offset") || 0));

    const cols = "call_id,campaign_id,campaign_name,lead_id,lead_name,phone,lead_company,call_no,source,assistant_id,agent_name,status,outcome_status,attempt_outcome,ended_reason,started_at,duration_seconds,cost_usd,sentiment,lead_status,is_positive,is_voicemail,interest_score,note,next_action,appointment_time,summary,transcript,has_recording,call_reply_track,analysis_status";
    const [calls, campaigns, agents] = await Promise.all([
        db.get<any[]>(`voice_call_log?${f.join("&")}&select=${cols}&order=started_at.desc.nullslast&limit=${limit}&offset=${offset}`),
        db.get<any[]>(`campaigns?workspace_id=${eq(s.workspaceId)}&voice_enabled=is.true&select=id,name&order=created_at.desc`),
        db.get<any[]>(`voice_agents?workspace_id=${eq(s.workspaceId)}&vapi_assistant_id=not.is.null&select=id,name,vapi_assistant_id`).catch(() => []),
    ]);
    return { calls, campaigns, agents, limit, offset, hasMore: calls.length === limit };
});
