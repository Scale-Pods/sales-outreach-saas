import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { ownCampaign } from "@/lib/whatsapp/campaign-admin";
import { campaignClicks } from "@/lib/whatsapp/clicks";
import { SEGMENTS, segmentLeads, type SegmentEnrolment, type SegmentMessage } from "@/lib/whatsapp/segments";
import { readInput } from '@/lib/validation/input';

/**
 * POST { segment } → saves the people of a campaign who clicked, or read without replying, or never read,
 * as a lead list, ready to be picked in a new campaign.
 */
export const dynamic = "force-dynamic";

const Body = z.object({ segment: z.enum(Object.keys(SEGMENTS) as [keyof typeof SEGMENTS, ...(keyof typeof SEGMENTS)[]]) });

async function all<T>(q: string): Promise<T[]> {
    const rows: T[] = [];
    for (let offset = 0; offset < 50_000; offset += 1000) {
        const page = await db.get<T[]>(`${q}&order=id.asc&limit=1000&offset=${offset}`);
        rows.push(...page);
        if (page.length < 1000) break;
    }
    return rows;
}

export const POST = handle(async (req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    const camp = await ownCampaign(s.workspaceId, id);
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Choose which people.");
    const segment = parsed.data.segment;
    const [enrolments, messages, clicks] = await Promise.all([
        all<SegmentEnrolment>(`campaign_leads?campaign_id=${eq(id)}&select=id,lead_id,status`),
        all<SegmentMessage>(`channel_messages?workspace_id=${eq(s.workspaceId)}&campaign_id=${eq(id)}&channel=eq.whatsapp&direction=eq.outbound&select=id,campaign_lead_id,status`),
        campaignClicks(id),
    ]);
    const leadIds = segmentLeads(segment, enrolments, messages, clicks);
    if (!leadIds.length) throw new HttpError(409, "Nobody in this campaign fits that yet.");

    const name = `${camp.name}: ${SEGMENTS[segment].list} (${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: camp.timezone || "UTC" })})`.slice(0, 120);
    const [list] = await db.insert<{ id: string }[]>("lead_lists", { workspace_id: s.workspaceId, name });
    for (let i = 0; i < leadIds.length; i += 500) {
        await db.insert("lead_list_members", leadIds.slice(i, i + 500).map((lead_id) => ({ list_id: list.id, lead_id })), { upsert: "list_id,lead_id", ignoreDuplicates: true });
    }
    return { list_id: list.id, name, count: leadIds.length };
});
