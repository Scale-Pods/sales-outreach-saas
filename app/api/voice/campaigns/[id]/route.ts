import { readRange } from "@/lib/date-range";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { storedCredential } from "@/lib/voice/vapi/server";
import { db, eq } from "@/lib/supabase/admin";
import { assertCanLaunch } from "@/lib/platform/plan";
import { trashSheet } from "@/lib/voice/sheets/google";
import { restoreNumber } from "@/lib/voice/campaigns/inbound";
import { getStack } from "@/lib/voice/profile";
import { isDialnexaAgent } from "@/lib/voice/stack";
import { getCampaign, parseSchedule, planLimits, toScheduleView, writeSteps } from "@/lib/voice/campaigns/campaigns";

type Ctx = { params: Promise<{ id: string }> };

const clean = (v: string) => v.replace(/[(),*%\\"]/g, " ").trim().slice(0, 80);
const OUTCOMES: Record<string, string> = {
    not_called: "&total_calls=eq.0",
    connected: "&connected_calls=gt.0",
    missed: "&total_calls=gt.0&connected_calls=eq.0",
    stopped: "&voice_stopped_at=not.is.null",
};

/** PostgREST filter for the lead list: search, call outcome, sentiment, contacted and the date range. */
function leadFilter(campaignId: string, sp: URLSearchParams) {
    const range = readRange(sp);
    const within = (col: string) => [range.from && `${col}.gte.${encodeURIComponent(range.from)}`, range.to && `${col}.lte.${encodeURIComponent(range.to)}`].filter(Boolean).join(",");
    const conditions: string[] = [];
    // leads added or called in the period
    if (range.from || range.to) conditions.push(`or(and(${within("created_at")}),and(${within("last_call_at")}))`);
    const q = clean(sp.get("q") || "");
    if (q) {
        const like = `*${encodeURIComponent(q)}*`;
        conditions.push(`or(first_name.ilike.${like},last_name.ilike.${like},phone.ilike.${like},company.ilike.${like},email.ilike.${like})`);
    }
    let filter = `campaign_id=${eq(campaignId)}${OUTCOMES[sp.get("outcome") || ""] ?? ""}`;
    const sentiment = clean(sp.get("sentiment") || "");
    if (sentiment) filter += `&last_sentiment=${eq(sentiment)}`;
    const contacted = sp.get("contacted");
    if (contacted === "yes") filter += "&call_reply_track=is.true";
    if (contacted === "no") filter += "&call_reply_track=not.is.true";
    if (conditions.length) filter += `&and=(${conditions.join(",")})`;
    return filter;
}

/**
 * Campaign + schedule + live numbers + one page of leads with their call_1..call_N.
 *   GET ?page=0&size=25&q=&outcome=&sentiment=&contacted=yes|no&from=&to= (or range=all)
 */
export const GET = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    const c = await getCampaign(s.workspaceId, id);
    const sp = new URL(req.url).searchParams;
    const size = Math.max(10, Math.min(100, Number(sp.get("size")) || 25));
    const page = Math.max(0, Math.min(10_000, Number(sp.get("page")) || 0));
    const filter = leadFilter(id, sp);
    const [steps, stats, leads, live, matching, campaignTotal] = await Promise.all([
        db.get<any[]>(`campaign_call_steps?campaign_id=${eq(id)}&select=call_no,day_offset,send_time&order=call_no.asc`),
        db.get<any[]>(`voice_campaign_stats?campaign_id=${eq(id)}&select=*`),
        db.get<any[]>(`voice_campaign_lead_status?${filter}&select=*&order=last_call_at.desc.nullslast,created_at.desc,campaign_lead_id.asc&offset=${page * size}&limit=${size}`),
        db.get<any[]>(
            `voice_call_attempts?campaign_id=${eq(id)}&status=in.(dialing,ringing,in_progress)&select=id,call_no,status,claimed_at,started_at,vapi_call_id,lead_id`,
        ),
        db.count(`voice_campaign_lead_status?${filter}&select=campaign_lead_id`),
        db.count(`campaign_leads?campaign_id=${eq(id)}`),
    ]);
    // leads whose one manual retry is already used
    const ids = leads.map((l) => l.campaign_lead_id).filter((v) => /^[0-9a-f-]{36}$/i.test(String(v)));
    const retried = new Set<string>(
        ids.length ? (await db.get<{ resource_id: string }[]>(`audit_logs?workspace_id=${eq(s.workspaceId)}&action=eq.voice.lead_retry&resource_id=in.(${ids.join(",")})&select=resource_id&limit=500`).catch(() => [])).map((r) => r.resource_id) : [],
    );
    for (const l of leads) l.retried = retried.has(l.campaign_lead_id);
    return {
        campaign: {
            id: c.id,
            name: c.name,
            status: c.status,
            assistantId: c.voice_assistant_id,
            phoneNumberId: c.voice_phone_number_id,
            inbound: c.voice_inbound_assistant_id ? { assistantId: c.voice_inbound_assistant_id, hours: c.voice_inbound_hours } : null,
            createdAt: c.created_at,
            schedule: toScheduleView(c, steps),
        },
        stats: stats[0] ?? null,
        leads,
        matching,
        total: campaignTotal,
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
        const dialnexa = (await getStack(s.workspaceId)) === "dialnexa";
        if (!(await storedCredential(s.workspaceId, dialnexa ? "dialnexa" : "vapi"))?.apiKey) throw new HttpError(400, `Connect your ${dialnexa ? "Dialnexa" : "Vapi"} key first (Agent studio → Setup).`);
        // an agent deployed before the setup was changed still lives at the other provider
        if (c.voice_assistant_id && isDialnexaAgent(c.voice_assistant_id) !== dialnexa) throw new HttpError(400, "This campaign's agent was deployed with a different voice setup. Deploy the agent again and select it here.");
        const aiKeys = await db.get<{ provider: string }[]>(`workspace_credentials?workspace_id=${eq(s.workspaceId)}&provider=in.(anthropic,openai)&status=eq.connected&select=provider&limit=1`);
        if (!aiKeys.length) throw new HttpError(400, "Connect your Anthropic or OpenAI key first (Agent studio → Setup → “Connect your AI key for call analysis”). Every call is analysed with it.");
        if (!c.voice_phone_number_id) {
            const [st] = await db.get<{ default_phone_number_id: string | null }[]>(`workspace_voice_settings?workspace_id=${eq(s.workspaceId)}&select=default_phone_number_id`).catch(() => []);
            if (!st?.default_phone_number_id) {
                throw new HttpError(400, (await getStack(s.workspaceId)) === "maqsam_vapi" ? "Your Maqsam number is not connected yet. Everything else is ready. As soon as our team connects the number it is attached to this campaign automatically, and then you can press Launch." : "This campaign has no phone number. Pick one in the campaign settings, then launch.");
            }
        }
        const leads = await db.get<any[]>(`campaign_leads?campaign_id=${eq(id)}&select=id&limit=1`);
        if (!leads.length) throw new HttpError(400, "Upload leads before launching.");
        const steps = await db.get<any[]>(`campaign_call_steps?campaign_id=${eq(id)}&select=call_no`);
        await assertCanLaunch(s.workspaceId, id, steps.length);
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
    // give the number back to the outbound agent; a Vapi problem must not block the delete
    if (c.voice_inbound_assistant_id && c.voice_phone_number_id) await restoreNumber(s.workspaceId, c.voice_phone_number_id, c.voice_assistant_id).catch(() => undefined);
    // a ready-made Google Sheet goes to the trash with its campaign (a customer's own sheet is never touched); never blocks the delete
    if (c.sheet_managed && c.sheet_id) await trashSheet(c.sheet_id).catch(() => undefined);
    await db.remove(`campaigns?id=${eq(c.id)}`);
    return { ok: true };
});
