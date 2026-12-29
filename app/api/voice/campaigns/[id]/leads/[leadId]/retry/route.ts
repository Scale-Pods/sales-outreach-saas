import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { getCampaign } from "@/lib/voice/campaigns/campaigns";

type Ctx = { params: Promise<{ id: string; leadId: string }> };

/** A call that did not connect can be tried again by hand: only once per lead, on every plan. */
const RETRYABLE = ["failed", "no_answer", "busy"];
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * POST — puts the lead's last unconnected call back in the queue to be dialled right away.
 * It is used once per lead (kept in the audit log, so deleting and re-adding nothing changes it);
 * the call still waits for the campaign to be live and for its calling days and hours.
 */
export const POST = handle(async (_req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const { id, leadId } = await ctx.params;
    if (!UUID.test(leadId)) throw new HttpError(400, "Invalid lead");
    const c = await getCampaign(s.workspaceId, id);
    const ws = `workspace_id=${eq(s.workspaceId)}`;

    const lead = (await db.get<any[]>(`campaign_leads?id=${eq(leadId)}&campaign_id=${eq(c.id)}&${ws}&select=id,voice_stopped_at,voice_stop_reason,call_reply_track`))[0];
    if (!lead) throw new HttpError(404, "Lead not found in this campaign");
    if (lead.voice_stopped_at) throw new HttpError(400, `This lead is stopped (${String(lead.voice_stop_reason || "stopped").replace(/_/g, " ")}), so it cannot be called again.`);

    const used = await db.count(`audit_logs?${ws}&action=eq.voice.lead_retry&resource_id=${eq(leadId)}`);
    if (used > 0) throw new HttpError(400, "This lead was already retried once. A call can be retried only one time per lead.");

    const attempts = await db.get<any[]>(`voice_call_attempts?campaign_lead_id=${eq(leadId)}&${ws}&select=id,call_no,status&order=call_no.desc`);
    if (attempts.some((a) => ["dialing", "ringing", "in_progress"].includes(a.status))) throw new HttpError(400, "A call to this lead is in progress right now.");
    const target = attempts.find((a) => RETRYABLE.includes(a.status));
    if (!target) throw new HttpError(400, "There is no unconnected call to retry for this lead.");

    // the record first: two presses at the same moment can only retry once
    const [mark] = await db.insert<{ id: string }[]>("audit_logs", { workspace_id: s.workspaceId, actor_user_id: s.userId || null, actor_email: s.email || null, action: "voice.lead_retry", resource_type: "campaign_lead", resource_id: leadId, metadata: { campaign_id: c.id, call_no: target.call_no, attempt_id: target.id } });
    if ((await db.count(`audit_logs?${ws}&action=eq.voice.lead_retry&resource_id=${eq(leadId)}`)) > 1) {
        if (mark?.id) await db.remove(`audit_logs?id=${eq(mark.id)}`).catch(() => undefined);
        throw new HttpError(400, "This lead was already retried once. A call can be retried only one time per lead.");
    }
    try {
        await db.update(`voice_call_attempts?id=${eq(target.id)}&${ws}&status=in.(${RETRYABLE.join(",")})`, {
            status: "scheduled",
            scheduled_for: new Date().toISOString(),
            attempts: 0,
            claimed_at: null,
            ended_at: null,
            outcome: null,
            error: null,
            slot_released: false,
        });
    } catch (e) {
        if (mark?.id) await db.remove(`audit_logs?id=${eq(mark.id)}`).catch(() => undefined);
        throw e;
    }
    return { ok: true, callNo: target.call_no, waiting: c.status !== "active" ? "The campaign is not live, so the call starts when you launch it." : "The call starts in a few seconds, during your calling days and hours." };
});
