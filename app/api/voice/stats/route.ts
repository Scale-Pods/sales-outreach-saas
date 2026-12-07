import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";

type Row = {
    campaign_id: string | null;
    campaign_name: string | null;
    agent_name: string | null;
    started_at: string | null;
    duration_seconds: number | null;
    cost_usd: number | null;
    sentiment: string | null;
    outcome_status: string | null;
    attempt_outcome: string | null;
    is_voicemail: boolean | null;
    is_positive: boolean | null;
    call_reply_track: boolean | null;
};

const connected = (r: Row) =>
    (r.attempt_outcome ?? r.outcome_status) === "completed" && r.call_reply_track !== null && !r.is_voicemail && !["voicemail", "no_answer", "ai_screener", "gatekeeper"].includes(r.sentiment ?? "");

/** Voice overview + analytics for the workspace (real calls only), ?days=7|30|90|0 */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const days = Math.max(0, Math.min(365, Number(new URL(req.url).searchParams.get("days") ?? 30)));
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - Math.max(0, days - 1));
    const range = days ? `&started_at=gte.${encodeURIComponent(from.toISOString())}` : "";
    const [rows, counters, campaigns, agents] = await Promise.all([
        db.get<Row[]>(`voice_call_log?workspace_id=${eq(s.workspaceId)}${range}&select=campaign_id,campaign_name,agent_name,started_at,duration_seconds,cost_usd,sentiment,outcome_status,attempt_outcome,is_voicemail,is_positive,call_reply_track&order=started_at.desc&limit=10000`),
        db.get<any[]>(`voice_live_counters?workspace_id=${eq(s.workspaceId)}&select=*`),
        db.get<any[]>(`campaigns?workspace_id=${eq(s.workspaceId)}&voice_enabled=is.true&select=id,status`),
        db.get<any[]>(`voice_agents?workspace_id=${eq(s.workspaceId)}&select=id,vapi_assistant_id`).catch(() => []),
    ]);

    const conn = rows.filter(connected);
    const durations = conn.map((r) => Number(r.duration_seconds || 0));
    const count = (key: (r: Row) => string | null) => {
        const m = new Map<string, number>();
        for (const r of rows) {
            const k = key(r);
            if (k) m.set(k, (m.get(k) ?? 0) + 1);
        }
        return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value }));
    };
    const byDay = new Map<string, { day: string; calls: number; connected: number }>();
    for (const r of rows) {
        if (!r.started_at) continue;
        const d = r.started_at.slice(0, 10);
        const x = byDay.get(d) ?? { day: d, calls: 0, connected: 0 };
        x.calls++;
        if (connected(r)) x.connected++;
        byDay.set(d, x);
    }
    const group = (key: (r: Row) => string | null) => {
        const m = new Map<string, { name: string; calls: number; connected: number; positive: number; replyTracked: number }>();
        for (const r of rows) {
            const k = key(r) ?? "Test calls";
            const x = m.get(k) ?? { name: k, calls: 0, connected: 0, positive: 0, replyTracked: 0 };
            x.calls++;
            if (connected(r)) x.connected++;
            if (r.is_positive) x.positive++;
            if (r.call_reply_track) x.replyTracked++;
            m.set(k, x);
        }
        return [...m.values()].sort((a, b) => b.calls - a.calls);
    };

    return {
        days,
        totals: {
            calls: rows.length,
            connected: conn.length,
            noAnswer: rows.filter((r) => (r.attempt_outcome ?? r.outcome_status) === "no_answer" || r.sentiment === "no_answer").length,
            voicemail: rows.filter((r) => r.is_voicemail || r.sentiment === "voicemail").length,
            positive: rows.filter((r) => r.is_positive).length,
            replyTracked: rows.filter((r) => r.call_reply_track).length,
            avgDuration: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0,
            talkMinutes: Math.round(durations.reduce((a, b) => a + b, 0) / 60),
            cost: Math.round(rows.reduce((a, r) => a + Number(r.cost_usd || 0), 0) * 100) / 100,
        },
        live: counters[0] ?? null,
        campaigns: { total: campaigns.length, active: campaigns.filter((c) => c.status === "active").length },
        agents: { total: agents.length, live: agents.filter((a) => a.vapi_assistant_id).length },
        sentiment: count((r) => r.sentiment),
        perDay: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
        byCampaign: group((r) => r.campaign_name),
        byAgent: group((r) => r.agent_name),
    };
});
