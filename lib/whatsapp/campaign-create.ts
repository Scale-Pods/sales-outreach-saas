/**
 * Saves a new WhatsApp campaign as a draft, for the campaigns page and the sidebar assistant.
 * Nothing is sent: only Start on the campaign does that.
 */
import type { z } from "zod";
import { HttpError } from "@/lib/platform/api";
import { db } from "@/lib/supabase/admin";
import { saveCampaignAi } from "./campaign-ai";
import { saveCampaignSchedule } from "./campaign-schedule";
import { CampaignInput, connectionPatch, replaceSteps, saveCampaignNumber, validTimezone } from "./campaign-admin";

const MIGRATION = "WhatsApp campaigns isn't switched on for your account yet. Please contact support.";
export const missingCampaignColumn = (e: any) => /channel|whatsapp_template|column/i.test(String(e?.message)) && /does not exist|PGRST|42703/i.test(`${e?.code} ${e?.message}`);

export async function createCampaignDraft(workspaceId: string, userId: string, c: z.infer<typeof CampaignInput>) {
    if (!validTimezone(c.timezone)) throw new HttpError(400, "That time zone isn't recognised.");
    if (c.send_window_start === c.send_window_end) throw new HttpError(400, "The sending hours can't start and end at the same time.");
    const numberPatch = await connectionPatch(workspaceId, c.connection_id);
    let created: any[];
    try {
        created = await db.insert<any[]>("campaigns", {
            workspace_id: workspaceId,
            created_by: userId,
            name: c.name,
            channel: "whatsapp",
            status: "draft",
            timezone: c.timezone,
            send_days: c.send_days,
            send_window_start: c.send_window_start,
            send_window_end: c.send_window_end,
            stop_on_reply: c.stop_on_reply,
            updated_at: new Date().toISOString(),
        });
    } catch (e) {
        if (missingCampaignColumn(e)) throw new HttpError(503, MIGRATION);
        throw e;
    }
    await replaceSteps(workspaceId, created[0].id, c.steps);
    await saveCampaignNumber(created[0].id, numberPatch);
    if (c.ai) await saveCampaignAi(workspaceId, created[0].id, c.ai, userId);
    if (c.schedule) await saveCampaignSchedule(workspaceId, created[0].id, c.schedule, userId);
    return { ...created[0], ...numberPatch };
}
