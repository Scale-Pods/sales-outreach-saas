import { HttpError, handle, requireRealWorkspace, requireWorkspace } from "@/lib/platform/api";
import { db, eq, supabaseConfigured } from "@/lib/supabase/admin";

/**
 * Workspace voice settings (workspace_voice_settings) + plan limits + connection status
 * + live counters. Everything the onboarding checklist and the Campaigns page need.
 */
export const GET = handle(async () => {
    const session = await requireWorkspace();
    if (!supabaseConfigured() || !session.real) {
        return { configured: supabaseConfigured(), signedInWithWorkspace: session.real, email: session.email };
    }
    const ws = session.workspaceId;
    const [wsRow, settings, creds, counters, campaigns] = await Promise.all([
        db.get<any[]>(`workspaces?id=${eq(ws)}&select=id,name,plan_id`),
        db.get<any[]>(`workspace_voice_settings?workspace_id=${eq(ws)}&select=*`),
        db.get<any[]>(`workspace_credentials?workspace_id=${eq(ws)}&select=provider,status,public_meta,verified_at`),
        db.get<any[]>(`voice_live_counters?workspace_id=${eq(ws)}&select=active_calls,dialed_today,due_now`),
        db.get<any[]>(`campaigns?workspace_id=${eq(ws)}&voice_enabled=is.true&select=id,status`),
    ]);
    const plan = wsRow[0]?.plan_id ?? "basic";
    const limits = (await db.get<any[]>(`plan_limits?plan_id=${eq(plan)}&select=*`))[0] ?? null;
    const s = settings[0] ?? null;
    if (s) delete s.webhook_token;
    const calls = await db.get<any[]>(`voice_calls?workspace_id=${eq(ws)}&select=call_id&limit=1`);
    return {
        configured: true,
        signedInWithWorkspace: true,
        email: session.email,
        workspace: { id: ws, name: wsRow[0]?.name ?? "Workspace", plan },
        limits,
        settings: s,
        credentials: Object.fromEntries(creds.map((r) => [r.provider, r])),
        counters: counters[0] ?? { active_calls: 0, dialed_today: 0, due_now: 0 },
        campaigns: { total: campaigns.length, active: campaigns.filter((c) => c.status === "active").length },
        hasCalls: calls.length > 0,
    };
});

const TIME = /^\d{2}:\d{2}$/;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** Saves the editable workspace voice settings (whitelisted fields only). */
export const PUT = handle(async (req) => {
    const s = await requireRealWorkspace();
    const b = (await req.json().catch(() => ({}))) as Record<string, any>;
    const plan = (await db.get<any[]>(`workspaces?id=${eq(s.workspaceId)}&select=plan_id`))[0]?.plan_id ?? "basic";
    const limits = (await db.get<any[]>(`plan_limits?plan_id=${eq(plan)}&select=*`))[0];

    const p: Record<string, unknown> = {};
    const int = (k: string, min: number, max: number) => {
        if (b[k] === undefined) return;
        const n = Math.round(Number(b[k]));
        if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${k} must be between ${min} and ${max}`);
        p[k] = n;
    };
    const bool = (k: string) => b[k] !== undefined && (p[k] = !!b[k]);
    const str = (k: string, max = 200) => b[k] !== undefined && (p[k] = b[k] === null || b[k] === "" ? null : String(b[k]).slice(0, max));

    bool("enabled");
    bool("paused");
    str("default_assistant_id", 64);
    str("default_phone_number_id", 64);
    str("timezone", 64);
    if (b.call_days !== undefined) {
        if (b.call_days !== null && (!Array.isArray(b.call_days) || b.call_days.some((d: string) => !DAYS.includes(d)))) throw new HttpError(400, "call_days must be mon..sun");
        p.call_days = b.call_days;
    }
    for (const k of ["call_window_start", "call_window_end"]) {
        if (b[k] !== undefined && b[k] !== null && b[k] !== "" && !TIME.test(b[k])) throw new HttpError(400, `${k} must be HH:MM`);
        str(k, 5);
    }
    if (b.max_concurrent !== undefined) {
        // Concurrency is locked per workspace until an admin sets concurrency_unlocked = true in the database.
        const cur = (await db.get<any[]>(`workspace_voice_settings?workspace_id=${eq(s.workspaceId)}&select=max_concurrent,concurrency_unlocked`))[0];
        // an unchanged value (possibly above the plan, bought through "call lines") needs no check
        if (Number(b.max_concurrent) === Number(cur?.max_concurrent ?? 4)) delete b.max_concurrent;
        else if (!cur?.concurrency_unlocked) throw new HttpError(403, "Use “Get more call lines” to change how many calls run at the same time.");
    }
    int("max_concurrent", 1, limits?.max_concurrent_calls ?? 4);
    int("daily_cap", 0, limits?.max_daily_calls ?? 100);
    int("ring_timeout_seconds", 10, 60);
    int("max_call_seconds", 30, 3600);
    int("reply_track_seconds", 5, 600);
    int("short_call_seconds", 0, 120);
    bool("stop_on_reply_track");
    bool("stop_on_positive");
    bool("stop_on_dnd");
    bool("stop_email_on_positive");
    str("analysis_prompt", 12000);
    for (const k of ["sentiment_labels", "lead_statuses", "positive_labels"]) {
        if (b[k] === undefined) continue;
        if (!Array.isArray(b[k]) || !b[k].length) throw new HttpError(400, `${k} must be a non-empty list`);
        p[k] = b[k].map((x: unknown) => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, 20);
    }
    for (const k of ["alert_webhook_url", "crm_webhook_url"]) {
        if (b[k] && !/^https:\/\//.test(String(b[k]))) throw new HttpError(400, `${k} must start with https://`);
        str(k, 500);
    }
    if (!Object.keys(p).length) throw new HttpError(400, "Nothing to update");

    await db.insert("workspace_voice_settings", { workspace_id: s.workspaceId }, { upsert: "workspace_id", ignoreDuplicates: true });
    const [row] = await db.update<any[]>(`workspace_voice_settings?workspace_id=${eq(s.workspaceId)}`, p);
    if (row) delete row.webhook_token;
    return { settings: row };
});
