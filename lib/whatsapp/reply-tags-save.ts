/**
 * Saves a teammate's correction of a chat's reply tag and moves the lead's CRM status to match.
 * Sends nothing to the customer and calls no model.
 */
import { dealFromReply } from "@/lib/crm/auto-deal";
import { restStore } from "@/lib/outreach/store";
import { db, eq } from "@/lib/supabase/admin";
import { dispatchWebhookEvent } from "@/lib/email/supabase-webhooks";
import { HttpError } from "@/lib/platform/api";
import { advanceDeals } from "./crm";
import { defer } from "./defer";
import { chatTag, crmStatusAfterTag, type ChatTag, type ReplyTag } from "./reply-tags";
import { TAG_SCRIPT, notSetUp, tagData } from "./reply-tags-data";

type Enrolment = { id: string; campaign_id: string; lead_id: string | null; crm_status: string | null };

/** The lead and the campaign this chat answers, found the way an incoming reply finds them. */
async function chatEnrolment(workspaceId: string, contact: string): Promise<{ enrolment: Enrolment | null; leadId: string | null }> {
    const messages = await db.get<{ direction: string; lead_id: string | null; campaign_lead_id: string | null }[]>(
        `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&contact=${eq(contact)}&select=direction,lead_id,campaign_lead_id&order=sent_at.desc&limit=100`,
    );
    const inbound = messages.filter((m) => m.direction === "inbound");
    let leadId = inbound.find((m) => m.lead_id)?.lead_id ?? messages.find((m) => m.lead_id)?.lead_id ?? null;
    if (!leadId) {
        const [lead] = await db.get<{ id: string }[]>(`leads?workspace_id=${eq(workspaceId)}&phone_e164=${eq(contact)}&select=id&limit=1`);
        leadId = lead?.id ?? null;
    }
    const campaignLeadId = inbound.find((m) => m.campaign_lead_id)?.campaign_lead_id ?? messages.find((m) => m.campaign_lead_id)?.campaign_lead_id ?? null;
    const cols = "select=id,campaign_id,lead_id,crm_status";
    let [enrolment] = campaignLeadId ? await db.get<Enrolment[]>(`campaign_leads?workspace_id=${eq(workspaceId)}&id=${eq(campaignLeadId)}&${cols}&limit=1`) : [];
    if (!enrolment && leadId) [enrolment] = await db.get<Enrolment[]>(`campaign_leads?workspace_id=${eq(workspaceId)}&lead_id=${eq(leadId)}&${cols}&order=updated_at.desc&limit=1`);
    return { enrolment: enrolment ?? null, leadId: leadId ?? enrolment?.lead_id ?? null };
}

export type TagSaved = {
    tag: ReplyTag | null;
    by: ChatTag["by"];
    /** the CRM status it moved to, when it moved */
    crm_status: string | null;
    /** false: this person is in no campaign, so there is no CRM status to move */
    in_crm: boolean;
    crm_failed?: boolean;
};

/** Saves a teammate's tag (null: back to what the replies say) and moves the lead's CRM status to match. */
export async function setReplyTag(input: { workspaceId: string; contact: string; tag: ReplyTag | null; byEmail: string | null }): Promise<TagSaved> {
    const { workspaceId, contact, tag } = input;
    const before = await tagData(workspaceId, [contact], true);
    if (!before.ready) throw new HttpError(503, `To change tags, run ${TAG_SCRIPT} in Supabase first.`);
    if (before.blocked.has(contact)) throw new HttpError(409, "This person asked to stop, so the tag stays Unsubscribe.");
    const previous = before.of(contact).tag;
    const now = new Date().toISOString();
    try {
        await db.insert(
            "whatsapp_chats",
            { workspace_id: workspaceId, contact, reply_tag: tag, reply_tag_by: tag ? input.byEmail : null, reply_tag_at: tag ? now : null, updated_at: now },
            { upsert: "workspace_id,contact" },
        );
    } catch (e) {
        if (notSetUp(e)) throw new HttpError(503, `To change tags, run ${TAG_SCRIPT} in Supabase first.`);
        throw e;
    }
    const after = chatTag({ replies: before.replies.get(contact) ?? [], manual: tag ? { tag, at: now } : null });
    const saved: TagSaved = { tag: after.tag, by: after.by, crm_status: null, in_crm: false };
    // the tag is saved by now: a CRM hiccup is told apart, not reported as "not saved"
    try {
        const { enrolment, leadId } = await chatEnrolment(workspaceId, contact);
        saved.in_crm = Boolean(enrolment);
        if (enrolment) {
            const next = crmStatusAfterTag(enrolment.crm_status, previous, after.tag);
            if (next) {
                await db.update(`campaign_leads?id=${eq(enrolment.id)}&workspace_id=${eq(workspaceId)}`, { crm_status: next, updated_at: now });
                saved.crm_status = next;
                defer(async () => {
                    await dispatchWebhookEvent(workspaceId, "lead.status_changed", {
                        channel: "whatsapp",
                        phone: contact,
                        lead_id: enrolment.lead_id,
                        campaign_lead_id: enrolment.id,
                        campaign_id: enrolment.campaign_id,
                        crm_status: next,
                        previous_status: enrolment.crm_status || "lead",
                    }).catch(() => undefined);
                });
            }
        }
        // a deal only ever moves forward, as it does when a reply comes in
        const forward = after.tag === "interested" || after.tag === "meeting_booked" ? after.tag : null;
        if (leadId && forward) await advanceDeals(workspaceId, leadId, forward);
        // a teammate marking the reply interested counts the same as the reply saying so
        if (tag && forward) await dealFromReply(restStore, { workspaceId, channel: "whatsapp", status: forward, leadId, phone: contact, campaignLeadId: enrolment?.id });
    } catch (e) {
        console.error("[whatsapp/reply-tags] CRM update failed:", e instanceof Error ? e.message : e);
        saved.crm_failed = true;
    }
    return saved;
}
