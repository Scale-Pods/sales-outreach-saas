/**
 * Sorts an incoming WhatsApp message once, with the classifier the email replies use (Gemini's decision
 * model, with the same fallbacks and the same monthly AI budget), and keeps the answer on the message.
 * The AI's reply triggers, the alerts and the analytics page all read that one answer.
 */
import { db, eq } from "@/lib/supabase/admin";
import { classifyInboundReply, type InboundTriageResult } from "@/lib/email/reply-classifier";
import { groupOf, type SortedReply } from "./reply-groups";
import { fillTemplate } from "./variables";

export type ReplySort = { sorted: SortedReply; triage: InboundTriageResult };

/** What we last wrote to them, as they read it: a bare "yes" means nothing without it. */
async function lastWords(workspaceId: string, body: string | null): Promise<string | null> {
    const m = /^\[template ([^\]]+)\] ?([\s\S]*)$/.exec(body || "");
    if (!m) return body;
    const [t] = await db.get<{ body_text: string | null }[]>(`whatsapp_templates?workspace_id=${eq(workspaceId)}&name=${eq(m[1])}&body_text=not.is.null&select=body_text&limit=1`).catch(() => []);
    return t?.body_text ? fillTemplate(t.body_text, m[2].split(" | ")) : m[2];
}

export async function sortReply(input: { workspaceId: string; messageId: string; contact: string; text: string; receivedAt: string }): Promise<ReplySort | null> {
    // WhatsApp gives whole seconds, so a reply can look up to a second older than what it answers
    const until = new Date(Date.parse(input.receivedAt) + 1000).toISOString();
    const [sent] = await db
        .get<{ body: string | null; sent_at: string }[]>(
            `channel_messages?workspace_id=${eq(input.workspaceId)}&channel=eq.whatsapp&direction=eq.outbound&contact=${eq(input.contact)}&status=neq.failed&sent_at=lte.${encodeURIComponent(until)}&select=body,sent_at&order=sent_at.desc&limit=1`,
        )
        .catch(() => []);
    const triage = await classifyInboundReply({ workspaceId: input.workspaceId, inboundBody: input.text, lastOutboundTouch: sent ? await lastWords(input.workspaceId, sent.body) : null }).catch(() => null);
    if (!triage) return null;
    const seconds = sent ? Math.max(0, (Date.parse(input.receivedAt) - Date.parse(sent.sent_at)) / 1000) : null;
    const sorted: SortedReply = {
        group: groupOf({ intent: triage.crm_intent, autoProb: triage.is_auto_reply_prob, text: input.text, seconds }),
        intent: triage.crm_intent,
        confidence: Math.round(triage.confidence * 100) / 100,
        urgency: Math.round(triage.urgency_score * 100) / 100,
        model: triage.classifier_model,
    };
    await keepSort(input.messageId, sorted);
    return { sorted, triage };
}

export async function keepSort(messageId: string, sorted: SortedReply) {
    const [m] = await db.get<{ meta: Record<string, unknown> | null }[]>(`channel_messages?id=${eq(messageId)}&select=meta&limit=1`).catch(() => []);
    if (m) await db.update(`channel_messages?id=${eq(messageId)}`, { meta: { ...(m.meta ?? {}), reply: sorted } }).catch(() => undefined);
}
