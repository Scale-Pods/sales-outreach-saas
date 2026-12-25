/**
 * A campaign's choice to send on each lead's local time, with hours set per country. Kept in
 * workspace_settings, one row per campaign, so it needs no new column. A campaign without a row sends
 * on its own time zone, as it always has.
 */
import { z } from "zod";
import { db, eq } from "@/lib/supabase/admin";
import { CAMPAIGN_TIME, WEEK, type CampaignSchedule } from "./country-hours";

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const HoursInput = z.object({ start: HHMM, end: HHMM, days: z.array(z.enum(WEEK)).min(1, "Pick at least one day for each country.") }).refine((h) => h.start < h.end, "A country's hours must start before they end.");
export const CampaignScheduleInput = z.object({
    lead_time: z.boolean(),
    countries: z
        .record(z.string().regex(/^[A-Z]{2}$/), HoursInput)
        .refine((c) => Object.keys(c).length <= 250, "Too many countries.")
        .default({}),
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
export async function reconsiderWaiting(campaignId: string) {
    const now = new Date().toISOString();
    await db.update(`campaign_leads?campaign_id=${eq(campaignId)}&status=eq.pending&retry_count=eq.0&last_error=is.null&next_send_at=gt.${encodeURIComponent(now)}`, { next_send_at: now }).catch(() => undefined);
}
