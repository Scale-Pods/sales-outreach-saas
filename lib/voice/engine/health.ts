import { db } from "@/lib/supabase/admin";
import { sendMail } from "@/lib/platform/mailer";
import { engineAlertEmail } from "./config";
import { esc, logRun } from "./shared";

/**
 * Scheduler health, per workspace: lines in use, calls waiting, stuck or rejected work.
 * Shown in the developer portal and e-mailed to the developers by runHealthWatch().
 * The heartbeat and "already alerted" markers live in voice_workflow_runs, so they survive
 * serverless cold starts and several servers.
 */

export type HealthState = "stuck" | "failing" | "attention" | "working" | "idle";
export type HealthIssue = { code: "stuck_queue" | "stuck_calls" | "rejected_dials" | "no_vapi_key" | "analysis_failed" | "analysis_stuck"; message: string };
export type WorkspaceHealth = {
    workspaceId: string;
    workspace: string;
    state: HealthState;
    enabled: boolean;
    paused: boolean;
    lines: { active: number; max: number };
    waiting: number;
    due: number;
    callsToday: number;
    failedLastHour: number;
    issues: HealthIssue[];
    campaigns: { id: string; name: string; waiting: number; due: number; live: number }[];
};
export type VoiceHealth = {
    engine: { lastBeat: string | null; ok: boolean };
    workspaces: WorkspaceHealth[];
    checkedAt: string;
};

const MIN = 60_000;
/** A due call that waits this long while a line is free means the scheduler is not picking it up. */
const STUCK_QUEUE_MIN = 15;
const HEARTBEAT_EVERY_MIN = 5;
const ENGINE_DOWN_MIN = 15;
const LIVE = ["dialing", "ringing", "in_progress"];

const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const q = <T = any[],>(path: string) => db.get<T>(path).catch(() => [] as unknown as T);

async function lastHeartbeat(): Promise<string | null> {
    const r = await q<{ created_at: string }[]>("voice_workflow_runs?event=eq.heartbeat&workspace_id=is.null&select=created_at&order=created_at.desc&limit=1");
    return r[0]?.created_at ?? null;
}

export async function getVoiceHealth(): Promise<VoiceHealth> {
    const dayAgo = iso(24 * 60 * MIN);
    const [settings, names, open, failed, today, credentials, analysisFailed, analysisPending, lastBeat] = await Promise.all([
        q<any[]>("workspace_voice_settings?select=*&limit=2000"),
        q<{ id: string; name: string }[]>("workspaces?select=id,name&limit=2000"),
        q<any[]>(
            `voice_call_attempts?status=in.(scheduled,${LIVE.join(",")})&select=workspace_id,campaign_id,status,slot_released,scheduled_for,claimed_at,campaigns(name,status,voice_enabled,voice_timezone,voice_call_days,voice_window_start,voice_window_end,timezone,send_days,send_window_start,send_window_end),campaign_leads(status,voice_stopped_at),leads(call_reply_track,phone)&order=scheduled_for.asc&limit=5000`,
        ),
        q<any[]>(`voice_call_attempts?status=eq.failed&updated_at=gte.${iso(60 * MIN)}&select=workspace_id,error&order=updated_at.desc&limit=1000`),
        q<{ workspace_id: string }[]>(`voice_call_attempts?claimed_at=gte.${dayAgo}&select=workspace_id&limit=5000`),
        q<{ workspace_id: string; provider: string }[]>("workspace_credentials?provider=eq.vapi&select=workspace_id,provider&limit=2000"),
        q<any[]>(`voice_calls?analysis_status=eq.failed&ended_at=gte.${dayAgo}&workspace_id=not.is.null&select=workspace_id,analysis_error&order=ended_at.desc&limit=1000`),
        q<{ workspace_id: string }[]>(`voice_calls?analysis_status=eq.pending&status=eq.ended&ended_at=gte.${dayAgo}&ended_at=lte.${iso(15 * MIN)}&workspace_id=not.is.null&select=workspace_id&limit=1000`),
        lastHeartbeat(),
    ]);

    const name = new Map(names.map((w) => [w.id, w.name]));
    const hasVapi = new Set(credentials.map((c) => c.workspace_id));
    const settingsBy = new Map(settings.map((s) => [s.workspace_id, s]));
    const ids = new Set<string>([...open, ...failed, ...today, ...analysisFailed, ...analysisPending].map((r) => r.workspace_id).filter(Boolean));
    for (const s of settings) if (s.enabled) ids.add(s.workspace_id);

    // calling window per campaign (same function the scheduler uses)
    const windows = new Map<string, Promise<boolean>>();
    const inWindow = (campaignId: string, c: any, s: any) => {
        if (!windows.has(campaignId))
            windows.set(
                campaignId,
                db
                    .rpc<boolean>("voice_in_window", {
                        p_tz: c.voice_timezone ?? s?.timezone ?? c.timezone ?? null,
                        p_days: c.voice_call_days ?? s?.call_days ?? c.send_days ?? null,
                        p_start: c.voice_window_start ?? s?.call_window_start ?? c.send_window_start ?? null,
                        p_end: c.voice_window_end ?? s?.call_window_end ?? c.send_window_end ?? null,
                    })
                    .catch(() => false),
            );
        return windows.get(campaignId)!;
    };

    const workspaces: WorkspaceHealth[] = [];
    for (const id of ids) {
        const s = settingsBy.get(id);
        const mine = open.filter((a) => a.workspace_id === id);
        const live = mine.filter((a) => LIVE.includes(a.status));
        const active = live.filter((a) => !a.slot_released).length;
        const max = Number(s?.max_concurrent ?? 4);
        const enabled = !!s?.enabled;
        const paused = !!s?.paused;
        const callsToday = today.filter((r) => r.workspace_id === id).length;
        const issues: HealthIssue[] = [];
        const campaigns = new Map<string, WorkspaceHealth["campaigns"][number]>();
        let due = 0;
        let overdue = 0;
        let oldest = 0;

        for (const a of mine) {
            const c = a.campaigns ?? {};
            const row = campaigns.get(a.campaign_id) ?? { id: a.campaign_id, name: c.name ?? "Campaign", waiting: 0, due: 0, live: 0 };
            campaigns.set(a.campaign_id, row);
            if (a.status !== "scheduled") {
                row.live++;
                continue;
            }
            row.waiting++;
            // only calls the scheduler is really allowed to place right now count as due
            if (Date.parse(a.scheduled_for) > Date.now()) continue;
            if (c.status !== "active" || !c.voice_enabled) continue;
            if (["replied", "unsubscribed"].includes(a.campaign_leads?.status) || a.campaign_leads?.voice_stopped_at) continue;
            if (a.leads?.call_reply_track || !a.leads?.phone) continue;
            if (!(await inWindow(a.campaign_id, c, s))) continue;
            row.due++;
            due++;
            const age = Math.round((Date.now() - Date.parse(a.scheduled_for)) / MIN);
            if (age >= STUCK_QUEUE_MIN) {
                overdue++;
                oldest = Math.max(oldest, age);
            }
        }

        const lineFree = active < max && callsToday < Number(s?.daily_cap ?? Infinity);
        if (due && enabled && !paused && !hasVapi.has(id)) issues.push({ code: "no_vapi_key", message: `${due} calls are due but no Vapi key is saved.` });
        else if (overdue && enabled && !paused && lineFree)
            issues.push({ code: "stuck_queue", message: `${overdue} due calls not placed, oldest waiting ${oldest} min with ${max - active} of ${max} lines free.` });

        const limitMs = (Number(s?.max_call_seconds ?? 600) + 600) * 1000;
        const hung = live.filter((a) => a.claimed_at && Date.now() - Date.parse(a.claimed_at) > limitMs).length;
        if (hung) issues.push({ code: "stuck_calls", message: `${hung} calls have been live far longer than the maximum call length.` });

        const rejected = failed.filter((r) => r.workspace_id === id);
        if (rejected.length) issues.push({ code: "rejected_dials", message: `${rejected.length} calls failed in the last hour. Latest: ${String(rejected[0].error ?? "no reason given").slice(0, 200)}` });

        const bad = analysisFailed.filter((r) => r.workspace_id === id);
        if (bad.length) issues.push({ code: "analysis_failed", message: `${bad.length} call analyses failed in 24 h. Latest: ${String(bad[0].analysis_error ?? "no reason given").slice(0, 200)}` });
        const waitingAnalysis = analysisPending.filter((r) => r.workspace_id === id).length;
        if (waitingAnalysis) issues.push({ code: "analysis_stuck", message: `${waitingAnalysis} ended calls still not analysed after 15 min.` });

        const has = (...codes: HealthIssue["code"][]) => issues.some((i) => codes.includes(i.code));
        const state: HealthState = has("stuck_queue", "stuck_calls", "no_vapi_key") ? "stuck" : has("rejected_dials") ? "failing" : issues.length ? "attention" : live.length || callsToday ? "working" : "idle";

        workspaces.push({
            workspaceId: id,
            workspace: name.get(id) ?? "—",
            state,
            enabled,
            paused,
            lines: { active, max },
            waiting: mine.length - live.length,
            due,
            callsToday,
            failedLastHour: rejected.length,
            issues,
            campaigns: [...campaigns.values()],
        });
    }

    const rank: Record<HealthState, number> = { stuck: 0, failing: 1, attention: 2, working: 3, idle: 4 };
    workspaces.sort((a, b) => rank[a.state] - rank[b.state] || b.lines.active - a.lines.active || a.workspace.localeCompare(b.workspace));
    return {
        engine: { lastBeat, ok: !!lastBeat && Date.now() - Date.parse(lastBeat) < ENGINE_DOWN_MIN * MIN },
        workspaces,
        checkedAt: new Date().toISOString(),
    };
}

/** Problems a customer has to fix themselves are repeated less often than engine faults. */
const REPEAT_MIN: Record<HealthIssue["code"], number> = { stuck_queue: 60, stuck_calls: 60, rejected_dials: 60, analysis_stuck: 60, no_vapi_key: 360, analysis_failed: 360 };

/** Writes the heartbeat and e-mails the developers about new problems. Called about once a minute. */
export async function runHealthWatch(): Promise<{ alerted: number }> {
    const previous = await lastHeartbeat();
    const gap = previous ? (Date.now() - Date.parse(previous)) / MIN : 0;
    if (!previous || gap >= HEARTBEAT_EVERY_MIN) await logRun({ workspace_id: null, workflow: "scheduler", event: "heartbeat", summary: "Engine running" });

    const health = await getVoiceHealth();
    const found: { key: string; repeat: number; title: string; message: string }[] = [];
    if (previous && gap >= ENGINE_DOWN_MIN)
        found.push({ key: "engine:down", repeat: 30, title: "Voice engine was not running", message: `No engine activity for ${Math.round(gap)} minutes (last: ${previous}). It is running again now.` });
    for (const w of health.workspaces)
        for (const i of w.issues) found.push({ key: `${w.workspaceId}:${i.code}`, repeat: REPEAT_MIN[i.code], title: w.workspace, message: i.message });
    if (!found.length) return { alerted: 0 };

    const sent = await q<{ created_at: string; details: { keys?: string[] } }[]>(`voice_workflow_runs?event=eq.health_alert&created_at=gte.${iso(360 * MIN)}&select=created_at,details&order=created_at.desc&limit=500`);
    const fresh = found.filter((f) => !sent.some((r) => r.details?.keys?.includes(f.key) && Date.now() - Date.parse(r.created_at) < f.repeat * MIN));
    if (!fresh.length) return { alerted: 0 };

    // marker first: a second server running the same minute then stays quiet
    await logRun({ workspace_id: null, workflow: "scheduler", event: "health_alert", status: "warning", summary: `${fresh.length} problem(s) found`, details: { keys: fresh.map((f) => f.key) } });
    const rows = fresh
        .map((f) => `<tr><td style="padding:8px 12px 8px 0;vertical-align:top;font-weight:bold;color:#111827">${esc(f.title)}</td><td style="padding:8px 0;color:#374151">${esc(f.message)}</td></tr>`)
        .join("");
    await sendMail({
        to: engineAlertEmail(),
        fromName: "ScalePods Voice Engine",
        subject: `Voice calling needs attention: ${fresh.length} problem${fresh.length === 1 ? "" : "s"}`,
        html: `<div style="font-family:Arial,Helvetica,sans-serif;background:#F5F7FA;padding:24px"><div style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #E5E7EB;border-radius:12px;padding:24px"><h2 style="margin:0 0 12px;font-size:18px;color:#111827">Voice calling needs attention</h2><table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table><p style="margin:16px 0 0;font-size:12px;color:#9CA3AF">Details: Developer portal → Voice operations → Scheduler health. The same problem is not e-mailed again for at least an hour.</p></div></div>`,
    }).catch(() => undefined);
    return { alerted: fresh.length };
}
