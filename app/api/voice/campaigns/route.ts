import { getStack } from "@/lib/voice/profile";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { assertCanCreateCampaign, recordUsage } from "@/lib/platform/plan";
import { parseSchedule, planLimits, toScheduleView } from "@/lib/voice/campaigns/campaigns";

/** Voice campaigns of the workspace, with their schedule and live numbers. */
export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    const [campaigns, steps, stats] = await Promise.all([
        db.get<any[]>(`campaigns?workspace_id=${eq(s.workspaceId)}&voice_enabled=is.true&select=*&order=created_at.desc`),
        db.get<any[]>(`campaign_call_steps?workspace_id=${eq(s.workspaceId)}&select=campaign_id,call_no,day_offset,send_time&order=call_no.asc`),
        db.get<any[]>(`voice_campaign_stats?workspace_id=${eq(s.workspaceId)}&select=*`),
    ]);
    return {
        campaigns: campaigns.map((c) => ({
            id: c.id,
            name: c.name,
            status: c.status,
            assistantId: c.voice_assistant_id,
            phoneNumberId: c.voice_phone_number_id,
            createdAt: c.created_at,
            schedule: toScheduleView(c, steps.filter((st) => st.campaign_id === c.id)),
            stats: stats.find((x) => x.campaign_id === c.id) ?? null,
        })),
    };
});

/** Creates a draft voice campaign with its call schedule. Leads are uploaded next, then it is launched. */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const b = (await req.json().catch(() => ({}))) as any;
    const name = String(b.name || "").trim().slice(0, 120);
    if (!name) throw new HttpError(400, "Give the campaign a name");
    const assistantId = String(b.assistantId || "").trim();
    const phoneNumberId = String(b.phoneNumberId || "").trim();
    if (!assistantId) throw new HttpError(400, "Pick the voice agent that will make the calls");
    // Maqsam customers get their number from the ScalePods team later: they can set the campaign up now and launch once it is connected
    if (!phoneNumberId && (await getStack(s.workspaceId)) !== "maqsam_vapi") throw new HttpError(400, "Pick the phone number to call from");

    await assertCanCreateCampaign(s.workspaceId);
    const { limits } = await planLimits(s.workspaceId);
    const { campaign, steps } = parseSchedule(b.schedule, limits);

    const [row] = await db.insert<any[]>("campaigns", {
        workspace_id: s.workspaceId,
        created_by: s.userId,
        name,
        status: "draft",
        timezone: campaign.voice_timezone,
        voice_enabled: true,
        voice_assistant_id: assistantId,
        voice_phone_number_id: phoneNumberId || null,
        ...campaign,
    });
    try {
        await db.insert("campaign_call_steps", steps.map((st) => ({ ...st, workspace_id: s.workspaceId, campaign_id: row.id })));
    } catch (e) {
        await db.remove(`campaigns?id=${eq(row.id)}`);
        throw e;
    }

    await recordUsage(s.workspaceId, "voice.campaign_created", s, { campaign_id: row.id });

    // First campaign: make its agent + number the workspace defaults (used for any call without its own).
    await db.update(`workspace_voice_settings?workspace_id=${eq(s.workspaceId)}&default_assistant_id=is.null`, { default_assistant_id: assistantId });
    if (phoneNumberId) await db.update(`workspace_voice_settings?workspace_id=${eq(s.workspaceId)}&default_phone_number_id=is.null`, { default_phone_number_id: phoneNumberId });

    return { id: row.id };
});
