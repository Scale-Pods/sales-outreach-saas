/**
 * A campaign's choice to send on each lead's local time, with hours set per country. Kept in
 * workspace_settings, one row per campaign, so it needs no new column. A campaign without a row sends
 * on its own time zone, as it always has.
 */
import { z } from "zod";
import { db, eq } from "@/lib/supabase/admin";
import { CAMPAIGN_TIME, WEEK, type CampaignSchedule } from "./country-hours";
import type { StepTiming } from "./timing";
import { MAX_GAP, MAX_LIMIT } from "./pacing";

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const HoursInput = z.object({ start: HHMM, end: HHMM, days: z.array(z.enum(WEEK)).min(1, "Pick at least one day for each country.") }).refine((h) => h.start !== h.end, "A country's hours can't start and end at the same time.");
const DateInput = z.string().refine((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d, "That date doesn't exist.");
const minutes = z.number().int().min(1).max(MAX_GAP);
const PaceInput = z.discriminatedUnion("mode", [z.object({ mode: z.literal("fast") }), z.object({ mode: z.literal("random"), min: minutes, max: minutes }), z.object({ mode: z.literal("fixed"), every: minutes }), z.object({ mode: z.literal("spread") })]);
const LimitInput = z.object({ max: z.number().int().min(1).max(MAX_LIMIT), per: z.enum(["day", "hour"]), count: z.enum(["sent", "delivered"]) });
export const CampaignScheduleInput = z.object({
    lead_time: z.boolean(),
    countries: z
        .record(z.string().regex(/^[A-Z]{2}$/), HoursInput)
        .refine((c) => Object.keys(c).length <= 250, "Too many countries.")
        .default({}),
    start_date: DateInput.nullable().optional(),
    end_date: DateInput.nullable().optional(),
    pace: PaceInput.optional(),
    limit: LimitInput.nullable().optional(),
}).superRefine((s, ctx) => {
    const wrong = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    if (s.start_date && s.end_date && s.end_date < s.start_date) wrong("The last day is before the first day.");
    if (s.pace?.mode === "random" && s.pace.min > s.pace.max) wrong("The shortest wait is longer than the longest one.");
    if (s.pace?.mode === "spread" && !s.limit) wrong("Set how many to send, so they can be spread out.");
});

const PREFIX = "whatsapp.campaign_schedule.";
const settingKey = (campaignId: string) => `${PREFIX}${campaignId}`;

/** A row that can't be understood is an error, not "no limits": nobody should be messaged at night for it. */
function read(value: unknown): CampaignSchedule {
    const p = CampaignScheduleInput.safeParse(value);
    if (!p.success) throw new Error("This campaign's sending hours by country can't be read. Open it and save it again.");
    return p.data;
}

/** Every campaign's schedule in a workspace, by campaign id. `null` marks one that can't be read. */
export async function campaignSchedules(workspaceId: string): Promise<Map<string, CampaignSchedule | null>> {
    const rows = await db.get<{ key: string; value: unknown }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=like.${PREFIX}*&select=key,value`);
    return new Map(
        rows
            .filter((r) => r.key.startsWith(PREFIX))
            .map((r) => {
                try {
                    return [r.key.slice(PREFIX.length), read(r.value)];
                } catch {
                    return [r.key.slice(PREFIX.length), null];
                }
            }),
    );
}

/** Throws when the choice can't be read: the sender then leaves the campaign for the next run. */
export async function loadCampaignSchedule(workspaceId: string, campaignId: string): Promise<CampaignSchedule> {
    const [row] = await db.get<{ value: unknown }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=${eq(settingKey(campaignId))}&select=value&limit=1`);
    return row ? read(row.value) : CAMPAIGN_TIME;
}

export async function saveCampaignSchedule(workspaceId: string, campaignId: string, schedule: CampaignSchedule, userId?: string | null) {
    await db.insert(
        "workspace_settings",
        { workspace_id: workspaceId, key: settingKey(campaignId), value: schedule, updated_by: userId ?? null, updated_at: new Date().toISOString() },
        { upsert: "workspace_id,key" },
    );
}

export async function removeCampaignSchedule(workspaceId: string, campaignId: string) {
    await db.remove(`workspace_settings?workspace_id=${eq(workspaceId)}&key=${eq(settingKey(campaignId))}`).catch(() => undefined);
}

/**
 * New hours apply to people already waiting. Those who haven't had a message yet are looked at again on
 * the next run, which sends to them or gives them their next time by the new hours.
 */
export async function reconsiderWaiting(campaignId: string, steps: (StepTiming & { step_order: number })[] = [], opts: { keepFirstStep?: boolean } = {}) {
    const now = new Date().toISOString();
    // people waiting for a step that goes out at one moment follow a changed moment
    for (const s of steps) {
        if (s.schedule_mode !== "exact" || !s.exact_send_at || s.step_order < 2) continue;
        await db.update(`campaign_leads?campaign_id=${eq(campaignId)}&status=eq.sent&current_step_order=eq.${s.step_order}&retry_count=eq.0&next_send_at=not.is.null`, { next_send_at: new Date(Math.max(Date.now(), Date.parse(s.exact_send_at))).toISOString() }).catch(() => undefined);
    }
    // keepFirstStep: a first message waiting for a later start day keeps its date
    const first = opts.keepFirstStep ? "&current_step_order=gt.1" : "";
    await db.update(`campaign_leads?campaign_id=${eq(campaignId)}&status=eq.pending${first}&retry_count=eq.0&last_error=is.null&next_send_at=gt.${encodeURIComponent(now)}`, { next_send_at: now }).catch(() => undefined);
}
