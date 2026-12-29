import { db } from "@/lib/supabase/admin";
import { syncDialnexaInbound } from "@/lib/voice/campaigns/inbound";
import { analyseCall } from "./call-analysis";
import { getRuntime } from "./call-events";
import { recordingPath, recordingPublicUrl } from "./config";
import { archiveRecording } from "./recording-archive";
import { mapLimit, reportEngineError } from "./shared";

/**
 * Safety net that makes the engine durable: the database is the queue. If a server restarted
 * while a call was being analysed, or a recording copy failed, the work is picked up here
 * (calls that ended 2 minutes – 24 hours ago). Everything is idempotent and leased.
 */
export async function runRecovery(): Promise<{ analyses: number; recordings: number }> {
    const now = Date.now();
    const from = new Date(now - 24 * 3600_000).toISOString();
    const analysisFrom = new Date(now - 7 * 86400_000).toISOString(); // calls re-queued after an AI key was added
    const to = new Date(now - 2 * 60_000).toISOString();
    const cols = "call_id,workspace_id,assistant_id,assistant_name,customer_name,customer_phone,ended_reason,duration_seconds,transcript,summary,recording_url,recording_path,analysis_status";

    const [pending, noCopy] = await Promise.all([
        db.get<any[]>(`voice_calls?analysis_status=eq.pending&status=eq.ended&workspace_id=not.is.null&ended_at=gte.${analysisFrom}&ended_at=lte.${to}&select=${cols}&order=ended_at.asc&limit=10`).catch(() => []),
        db.get<any[]>(`voice_calls?recording_path=is.null&duration_seconds=gt.0&workspace_id=not.is.null&ended_at=gte.${from}&ended_at=lte.${to}&select=${cols}&order=ended_at.asc&limit=10`).catch(() => []),
    ]);

    let analyses = 0;
    let recordings = 0;
    const runtimes = new Map<string, Promise<Awaited<ReturnType<typeof getRuntime>>>>();
    const rt = (row: any) => {
        const k = `${row.workspace_id}|${row.assistant_id ?? ""}`;
        if (!runtimes.has(k)) runtimes.set(k, getRuntime(row.workspace_id, row.assistant_id));
        return runtimes.get(k)!;
    };

    // Dialnexa numbers: open and close incoming calls on schedule, and after the plan's allowance resets
    await syncDialnexaInbound().catch((e) => reportEngineError("recovery: dialnexa inbound", e));

    await mapLimit(noCopy, 3, async (row) => {
        try {
            const r = await rt(row);
            if (await archiveRecording({ callId: row.call_id, workspaceId: row.workspace_id, vapiKey: r?.vapi?.apiKey })) {
                recordings++;
                const same = pending.find((p) => p.call_id === row.call_id);
                if (same) same.recording_url = recordingPublicUrl(recordingPath(row.workspace_id, row.call_id));
            }
        } catch (e) {
            await reportEngineError("recovery: recording", e);
        }
    });
    await mapLimit(pending, 3, async (row) => {
        try {
            await analyseCall(
                { call_id: row.call_id, agent_name: row.assistant_name, customer_name: row.customer_name, customer_phone: row.customer_phone, ended_reason: row.ended_reason, duration_seconds: row.duration_seconds != null ? Number(row.duration_seconds) : null, transcript: row.transcript || (row.summary ? `(No transcript received. Call summary: ${row.summary})` : "") },
                await rt(row),
                row,
            );
            analyses++;
        } catch (e) {
            await reportEngineError("recovery: analysis", e);
        }
    });
    return { analyses, recordings };
}
