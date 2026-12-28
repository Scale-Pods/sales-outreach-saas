/**
 * A WhatsApp reply moves the sales pipeline the way an e-mail reply does: the person's CRM status, any
 * deal they already have, and the workspace's webhooks (for Zapier, a CRM or anything else).
 */
import { db, eq } from "@/lib/supabase/admin";
import { dispatchWebhookEvent } from "@/lib/email/supabase-webhooks";
import { resolveNextCrmStatus } from "@/lib/email/supabase-reply-sync";
import { dealFromReply } from "@/lib/crm/auto-deal";
import { restStore } from "@/lib/outreach/store";
import type { ReplySort } from "./replies";
import { isAutomatic } from "./reply-groups";

/** What a sorted reply says about where the person is in the pipeline; null when it says nothing. */
export function crmStatusFor(sort: Pick<ReplySort, "sorted"> | null): string | null {
    if (!sort) return null;
    const { group, intent, confidence } = sort.sorted;
    if (isAutomatic(group)) return null;
    if (group === "opted_out") return "unsubscribe";
    if (intent === "meeting_booked") return confidence >= 0.5 ? "meeting_booked" : null;
    if (group === "booking" || group === "positive") return confidence >= 0.5 ? "interested" : null;
    if (group === "not_interested" || group === "wrong_person") return confidence >= 0.7 ? group : null;
    return null;
}

/** Pipeline stages a reply may move a deal between. A deal is never moved back, won or closed by a message. */
const DEAL_ORDER = ["lead", "interested", "meeting_booked"];

export async function advanceDeals(workspaceId: string, leadId: string, status: string) {
    const to = DEAL_ORDER.indexOf(status);
    if (to <= 0) return;
    const behind = DEAL_ORDER.slice(0, to);
    await db.update(`crm_deals?workspace_id=${eq(workspaceId)}&lead_id=${eq(leadId)}&stage=in.(${behind.join(",")})`, { stage: status, updated_at: new Date().toISOString() });
}

export type ReplyEvent = {
    workspaceId: string;
    contact: string;
    name: string | null;
    text: string;
    leadId: string | null;
    campaignId: string | null;
    campaignLeadId: string | null;
    sort: ReplySort | null;
    optedOut?: boolean;
};

export async function recordReplyInCrm(input: ReplyEvent): Promise<{ status: string | null }> {
    const { workspaceId } = input;
    const status = input.optedOut ? "unsubscribe" : crmStatusFor(input.sort);
    const who = { channel: "whatsapp", phone: input.contact, name: input.name, lead_id: input.leadId, campaign_id: input.campaignId, campaign_lead_id: input.campaignLeadId };
    await dispatchWebhookEvent(workspaceId, input.optedOut ? "whatsapp.unsubscribed" : "whatsapp.replied", {
        ...who,
        message: input.text.slice(0, 2000),
        ...(input.sort ? { reply_group: input.sort.sorted.group, intent: input.sort.sorted.intent } : {}),
    });
    if (!status) return { status: null };

    // the enrolment this reply answers, else the person's most recent one
    const [enrolment] = input.campaignLeadId
        ? await db.get<{ id: string; campaign_id: string; crm_status: string | null }[]>(`campaign_leads?workspace_id=${eq(workspaceId)}&id=${eq(input.campaignLeadId)}&select=id,campaign_id,crm_status&limit=1`)
        : input.leadId
          ? await db.get<{ id: string; campaign_id: string; crm_status: string | null }[]>(`campaign_leads?workspace_id=${eq(workspaceId)}&lead_id=${eq(input.leadId)}&select=id,campaign_id,crm_status&order=updated_at.desc&limit=1`)
          : [];
    let changed: string | null = null;
    if (enrolment) {
        const next = resolveNextCrmStatus(enrolment.crm_status, status);
        if (next !== (enrolment.crm_status || "lead")) {
            await db.update(`campaign_leads?id=${eq(enrolment.id)}`, { crm_status: next, updated_at: new Date().toISOString() });
            changed = next;
            await dispatchWebhookEvent(workspaceId, "lead.status_changed", { ...who, campaign_lead_id: enrolment.id, campaign_id: enrolment.campaign_id, crm_status: next, previous_status: enrolment.crm_status || "lead" });
        }
    }
    if (input.leadId) await advanceDeals(workspaceId, input.leadId, status).catch((e) => console.error("[whatsapp/crm] deal:", e?.message));
    // an interested reply also opens a deal (or moves one saved on their other record): lib/crm/auto-deal.ts
    await dealFromReply(restStore, { workspaceId, channel: "whatsapp", status, leadId: input.leadId, phone: input.contact, campaignLeadId: enrolment?.id ?? input.campaignLeadId });
    return { status: changed };
}
