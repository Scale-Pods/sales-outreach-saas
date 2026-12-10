import { rangeFilter, readRange } from "@/lib/date-range";
import { handle } from "@/lib/platform/api";
import { db } from "@/lib/supabase/admin";
import { requirePlatformAdmin } from "@/lib/admin/server";
import { runVoiceEngineTick } from "@/lib/voice/engine";
import { getVoiceHealth } from "@/lib/voice/engine/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Voice operations across every workspace: recent calls, the call queue, failures and engine activity. */
export const GET = handle(async (req) => {
    await requirePlatformAdmin();
    const q = <T = any[],>(path: string) => db.get<T>(path).catch(() => [] as unknown as T);
    const range = readRange(new URL(req.url).searchParams);
    const nowIso = encodeURIComponent(new Date().toISOString());
    const [health, workspaces, calls, failed, runErrors, lastRuns, scheduled, due, live] = await Promise.all([
        getVoiceHealth(),
        q<{ id: string; name: string }[]>("workspaces?select=id,name&limit=2000"),
        q("voice_call_log?select=call_id,workspace_id,campaign_name,lead_name,phone,call_no,source,agent_name,status,attempt_outcome,ended_reason,sentiment,lead_status,duration_seconds,cost_usd,analysis_status,started_at&order=started_at.desc.nullslast&limit=150" + rangeFilter("started_at", range)),
        q("voice_call_attempts?status=eq.failed&select=id,workspace_id,campaign_id,call_no,status,attempts,error,scheduled_for,updated_at&order=updated_at.desc&limit=100" + rangeFilter("updated_at", range)),
        q("voice_workflow_runs?status=eq.error&select=workspace_id,workflow,event,status,call_id,summary,created_at&order=created_at.desc&limit=60" + rangeFilter("created_at", range)),
        q("voice_workflow_runs?event=not.in.(heartbeat,health_alert)&select=workflow,created_at&order=created_at.desc&limit=1"),
        db.count("voice_call_attempts?status=eq.scheduled").catch(() => 0),
        db.count(`voice_call_attempts?status=eq.scheduled&scheduled_for=lte.${nowIso}`).catch(() => 0),
        db.count("voice_call_attempts?status=in.(dialing,ringing,in_progress)").catch(() => 0),
    ]);
    const name = new Map(workspaces.map((w) => [w.id, w.name]));
    const tag = <T extends { workspace_id?: string | null }>(r: T) => ({ ...r, workspace: r.workspace_id ? (name.get(r.workspace_id) ?? "—") : "—" });
    return {
        health,
        queue: { scheduled, due, live },
        lastActivity: lastRuns[0]?.created_at ?? null,
        calls: calls.map(tag),
        failed: failed.map(tag),
        runErrors: runErrors.map(tag),
    };
});

/** POST { action: "tick" } runs one pass of the voice engine now (scheduler + monitor + recovery). */
export const POST = handle(async () => {
    await requirePlatformAdmin();
    return { ok: true, result: await runVoiceEngineTick({ recovery: true }) };
});
