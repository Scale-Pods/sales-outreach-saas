import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { storedCredential } from "@/lib/voice/vapi/server";
import { db, eq } from "@/lib/supabase/admin";
import { getCampaign, parseSchedule, planLimits, toScheduleView, writeSteps } from "@/lib/voice/campaigns/campaigns";

type Ctx = { params: Promise<{ id: string }> };

/** Campaign + schedule + live numbers + every lead with its call_1..call_N. */
export const GET = handle(async (_req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    const c = await getCampaign(s.workspaceId, id);
    const [steps, stats, leads, live] = await Promise.all([
        db.get<any[]>(`campaign_call_steps?campaign_id=${eq(id)}&select=call_no,day_offset,send_time&order=call_no.asc`),
        db.get<any[]>(`voice_campaign_stats?campaign_id=${eq(id)}&select=*`),
        db.get<any[]>(`voice_campaign_lead_status?campaign_id=${eq(id)}&select=*&order=created_at.desc&limit=1000`),
        db.get<any[]>(
            `voice_call_attempts?campaign_id=${eq(id)}&status=in.(dialing,ringing,in_progress)&select=id,call_no,status,claimed_at,started_at,vapi_call_id,lead_id`,
        ),
    ]);
    return {
        campaign: {
            id: c.id,
            name: c.name,
            status: c.status,
            assistantId: c.voice_assistant_id,
            phoneNumberId: c.voice_phone_number_id,
            createdAt: c.created_at,
            schedule: toScheduleView(c, steps),
        },
        stats: stats[0] ?? null,
        leads,
        live,
    };
});

/**
 * { action: "launch" | "pause" }       start / stop calling
 * { schedule, name?, assistantId?, phoneNumberId? }  edit; calls not made yet are re-planned
 */
export const PATCH = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    const c = await getCampaign(s.workspaceId, id);
    const b = (await req.json().catch(() => ({}))) as any;

    if (b.action === "launch") {
        if (!(await storedCredential(s.workspaceId, "vapi"))?.apiKey) throw new HttpError(400, "Connect your Vapi key first (Agent studio → Vapi setup).");
        const aiKeys = await db.get<{ provider: string }[]>(`workspace_credentials?workspace_id=${eq(s.workspaceId)}&provider=in.(anthropic,openai)&status=eq.connected&select=provider&limit=1`);
        if (!aiKeys.length) throw new HttpError(400, "Connect your Anthropic or OpenAI key first (Agent studio → Setup → “Connect your AI key for call analysis”). Every call is analysed with it.");
        const leads = await db.get<any[]>(`campaign_leads?campaign_id=${eq(id)}&select=id&limit=1`);
        if (!leads.length) throw new HttpError(400, "Upload leads before launching.");
        await db.update(`campaigns?id=${eq(id)}`, { status: "active" });
        // upsert: a workspace without a settings row would otherwise never be dialled
        await db.insert("workspace_voice_settings", { workspace_id: s.workspaceId, enabled: true, paused: false }, { upsert: "workspace_id" });
        return { ok: true, status: "active" };
    }
    if (b.action === "pause") {
        await db.update(`campaigns?id=${eq(id)}`, { status: "paused" });
        return { ok: true, status: "paused" };
    }

    const patch: Record<string, unknown> = {};
    if (b.name !== undefined) {
        const name = String(b.name).trim().slice(0, 120);
        if (!name) throw new HttpError(400, "Name cannot be empty");
        patch.name = name;
    }
    if (b.assistantId) patch.voice_assistant_id = String(b.assistantId);
    if (b.phoneNumberId) patch.voice_phone_number_id = String(b.phoneNumberId);
    let rescheduled: number | null = null;
    if (b.schedule) {
        const { limits } = await planLimits(s.workspaceId);
        const { campaign, steps } = parseSchedule(b.schedule, limits);
        Object.assign(patch, campaign);
        if (Object.keys(patch).length) await db.update(`campaigns?id=${eq(c.id)}`, patch);
        await writeSteps(s.workspaceId, c.id, steps);
        rescheduled = await db.rpc<number>("voice_reschedule_campaign", { p_campaign_id: c.id });
    } else if (Object.keys(patch).length) {
        await db.update(`campaigns?id=${eq(c.id)}`, patch);
    }
    return { ok: true, rescheduled };
});

export const DELETE = handle(async (_req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    const c = await getCampaign(s.workspaceId, id);
    const live = await db.get<any[]>(`voice_call_attempts?campaign_id=${eq(c.id)}&status=in.(dialing,ringing,in_progress)&select=id&limit=1`);
    if (live.length) throw new HttpError(409, "A call from this campaign is live — pause it and wait for the call to end.");
    await db.remove(`campaigns?id=${eq(c.id)}`);
    return { ok: true };
});
