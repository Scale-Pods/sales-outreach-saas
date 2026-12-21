import { linesCeiling } from "@/lib/platform/plan-limits";
import { getStack } from "@/lib/voice/profile";
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { planFor } from "@/lib/platform/plan";

/** Shared by the campaign API routes: validates the call schedule the user picked. */

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export type ScheduleInput = {
    timezone: string;
    days: string[];
    windowStart: string;
    windowEnd: string;
    calls: { gapDays: number; time: string | null }[];
};

export async function planLimits(workspaceId: string) {
    const { tier, limits: l } = await planFor(workspaceId);
    return { plan: tier, limits: { max_calls_per_lead: l.callsPerLead, max_cadence_days: l.followUpDays, max_concurrent_calls: linesCeiling(l, await getStack(workspaceId)) } };
}

export function validTimezone(tz: string) {
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
    } catch {
        return false;
    }
}

/** Returns the campaign columns + call steps (day_offset is the running total of the gaps). */
export function parseSchedule(s: Partial<ScheduleInput> | undefined, limits: { max_calls_per_lead: number; max_cadence_days: number }) {
    if (!s) throw new HttpError(400, "Missing call schedule");
    const tz = String(s.timezone || "").trim();
    if (!validTimezone(tz)) throw new HttpError(400, "Pick a valid timezone");
    const days = Array.isArray(s.days) ? [...new Set(s.days.map((d) => String(d).toLowerCase()))] : [];
    if (!days.length || days.some((d) => !(WEEKDAYS as readonly string[]).includes(d))) throw new HttpError(400, "Pick at least one calling day");
    if (!TIME.test(String(s.windowStart)) || !TIME.test(String(s.windowEnd))) throw new HttpError(400, "Calling hours must be HH:MM");
    if (String(s.windowStart) >= String(s.windowEnd)) throw new HttpError(400, "Calling hours: the end must be after the start");
    const calls = Array.isArray(s.calls) ? s.calls : [];
    if (!calls.length) throw new HttpError(400, "Add at least one call");
    if (calls.length > limits.max_calls_per_lead) throw new HttpError(400, `Your plan allows up to ${limits.max_calls_per_lead} calls per lead`);

    let offset = 0;
    const steps = calls.map((c, i) => {
        const gap = i === 0 ? Math.max(0, Math.round(Number(c.gapDays) || 0)) : Math.round(Number(c.gapDays));
        if (!Number.isFinite(gap) || gap < 0 || gap > 60) throw new HttpError(400, `Call ${i + 1}: the gap must be 0–60 days`);
        offset += gap;
        const time = c.time ? String(c.time) : null;
        if (time && !TIME.test(time)) throw new HttpError(400, `Call ${i + 1}: time must be HH:MM`);
        if (time && (time < String(s.windowStart) || time >= String(s.windowEnd))) {
            throw new HttpError(400, `Call ${i + 1}: ${time} is outside the calling hours ${s.windowStart}–${s.windowEnd}`);
        }
        // call_1 on day 0 with no fixed time = "Right away": due the moment the lead is added
        return { call_no: i + 1, day_offset: offset, send_time: time, enabled: true, immediate: i === 0 && offset === 0 && !time };
    });
    if (offset >= limits.max_cadence_days)
        throw new HttpError(400, limits.max_cadence_days <= 1 ? "Your plan calls on the same day only. Upgrade in Billing for follow-up calls on later days." : `The last call is on day ${offset}; your plan allows a ${limits.max_cadence_days}-day loop`);

    return {
        campaign: {
            voice_timezone: tz,
            voice_call_days: days,
            voice_window_start: s.windowStart,
            voice_window_end: s.windowEnd,
            cadence_days: Math.max(1, Math.min(limits.max_cadence_days, Math.max(30, offset + 1))),
        },
        steps,
    };
}

/** Replaces the call steps of a campaign. */
export async function writeSteps(workspaceId: string, campaignId: string, steps: ReturnType<typeof parseSchedule>["steps"]) {
    await db.remove(`campaign_call_steps?campaign_id=${eq(campaignId)}`);
    const rows = steps.map((st) => ({ ...st, workspace_id: workspaceId, campaign_id: campaignId }));
    try {
        await db.insert("campaign_call_steps", rows);
    } catch (e) {
        // 20261127 migration not run yet (no "immediate" column): save without it
        if (!/immediate/i.test((e as Error).message)) throw e;
        await db.insert("campaign_call_steps", rows.map(({ immediate: _i, ...r }) => r));
    }
}

/** Campaign row (scoped to the workspace) or 404. */
export async function getCampaign(workspaceId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Invalid campaign id");
    const row = (await db.get<any[]>(`campaigns?id=${eq(id)}&workspace_id=${eq(workspaceId)}&select=*`))[0];
    if (!row) throw new HttpError(404, "Campaign not found");
    return row;
}

/** Schedule as the UI edits it (gaps instead of running day offsets). */
export function toScheduleView(c: any, steps: any[]) {
    let prev = 0;
    return {
        timezone: c.voice_timezone || c.timezone,
        days: c.voice_call_days || c.send_days,
        windowStart: c.voice_window_start || c.send_window_start,
        windowEnd: c.voice_window_end || c.send_window_end,
        calls: [...steps]
            .sort((a, b) => a.call_no - b.call_no)
            .map((st, i) => {
                const gap = i === 0 ? st.day_offset : st.day_offset - prev;
                prev = st.day_offset;
                return { gapDays: gap, time: st.send_time };
            }),
    };
}
