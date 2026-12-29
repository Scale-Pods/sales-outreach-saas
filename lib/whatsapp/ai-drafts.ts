/**
 * AI replies that wait: a draft for a person to approve, or a reply scheduled by a trigger's delay.
 * The email Reply Agent keeps the same two kinds in ai_drafts; WhatsApp keeps its own table so neither
 * channel touches the other's rows (11_ai_drafts_and_takeover.sql).
 *
 * A "send a template" or "follow up later" rule keeps its approved template on the draft
 * (20270126_draft_templates.sql); those are also checked against opt-outs and replies on every channel.
 *
 * A draft only ever goes out if, at that moment, the 24-hour window is open, no person has taken over the
 * chat, the contact hasn't opted out and the customer hasn't written again since (a newer message gets
 * its own reply, so the older draft is out of date).
 */
import { db, eq } from "@/lib/supabase/admin";
import { activeHold } from "./holds";
import { computeWhatsAppWindow } from "./inbound";
import { RULE_DRAFT_ACTIONS, hasTemplateRoom, type RuleTemplate } from "./rule-actions";
import { lastInboundAt, sendWhatsApp } from "./send";
import { isNotAReply } from "@/lib/outreach/auto-reply";
import { mayContact } from "@/lib/outreach/contact";
import { asksSomething, isShortAck } from "@/lib/agents/reply-policy";
import { restStore } from "@/lib/outreach/store";

export type AiDraft = {
    id: string;
    contact: string;
    lead_id: string | null;
    inbound_message_id: string | null;
    trigger_id: string | null;
    trigger_name: string | null;
    action: string;
    body: string;
    status: "pending" | "scheduled" | "sent" | "dismissed" | "expired" | "failed";
    send_at: string | null;
    created_at: string;
    /** set on a rule's template; the column comes with 20270126_draft_templates.sql */
    template?: RuleTemplate | null;
};
// every column, so this works before and after the template one is added
const COLS = "*";
const isRuleDraft = (d: { action: string }) => RULE_DRAFT_ACTIONS.includes(d.action);

/** Saves a draft. Null when the table isn't there yet or this inbound message already has one. */
export async function saveDraft(input: {
    workspaceId: string;
    contact: string;
    leadId: string | null;
    inboundMessageId: string | null;
    trigger: { id: string; name: string; action: string } | null;
    body: string;
    template?: RuleTemplate | null;
    sendAt?: string | null;
}): Promise<AiDraft | null> {
    try {
        const [row] = await db.insert<AiDraft[]>("whatsapp_ai_drafts", {
            workspace_id: input.workspaceId,
            contact: input.contact,
            lead_id: input.leadId,
            inbound_message_id: input.inboundMessageId,
            trigger_id: input.trigger?.id ?? null,
            trigger_name: input.trigger?.name ?? null,
            action: input.trigger?.action ?? "draft",
            body: input.body.slice(0, 4096),
            status: input.sendAt ? "scheduled" : "pending",
            send_at: input.sendAt ?? null,
            created_at: new Date().toISOString(),
            // without the column this fails as a whole: a template is never kept as if it were plain words
            ...(input.template ? { template: input.template } : {}),
        });
        return row ?? null;
    } catch (e) {
        if (input.template && /column|PGRST204|42703/i.test(String((e as Error)?.message))) console.error("[whatsapp/ai-drafts] run supabase/migrations/whatsapp/20270126_draft_templates.sql to keep templates waiting");
        return null; // duplicate webhook, or the migration hasn't run
    }
}

/** The drafts still open for one contact, newest first. */
export async function openDrafts(workspaceId: string, contact: string) {
    const rows = await db
        .get<AiDraft[]>(`whatsapp_ai_drafts?workspace_id=${eq(workspaceId)}&contact=${eq(contact)}&status=in.(pending,scheduled)&select=${COLS}&order=created_at.desc&limit=5`)
        .catch(() => [] as AiDraft[]);
    return rows.map(({ id, contact, lead_id, inbound_message_id, trigger_id, trigger_name, action, body, status, send_at, created_at, template }) => ({ id, contact, lead_id, inbound_message_id, trigger_id, trigger_name, action, body, status, send_at, created_at, template: Boolean(template), followup: action === "schedule_followup" }));
}

/** How many drafts wait per contact, for the conversation list. */
export async function openDraftCounts(workspaceId: string): Promise<Map<string, number>> {
    const rows = await db
        .get<{ contact: string }[]>(`whatsapp_ai_drafts?workspace_id=${eq(workspaceId)}&status=eq.pending&select=contact&limit=500`)
        .catch(() => []);
    const out = new Map<string, number>();
    for (const r of rows) out.set(r.contact, (out.get(r.contact) ?? 0) + 1);
    return out;
}

/**
 * Any draft still open for this contact is out of date once the customer writes again or a person replies.
 * `keepApprovals`: they wrote again, so drafts a rule says a person must approve stay waiting.
 */
export async function expireOpenDrafts(workspaceId: string, contact: string, except?: string, keepApprovals = false) {
    await db
        .update(`whatsapp_ai_drafts?workspace_id=${eq(workspaceId)}&contact=${eq(contact)}&status=in.(pending,scheduled)${except ? `&id=neq.${encodeURIComponent(except)}` : ""}${keepApprovals ? "&action=neq.draft" : ""}`, {
            status: "expired",
            decided_at: new Date().toISOString(),
        })
        .catch(() => undefined);
}

/** They write again, so a rule's waiting template or follow-up is out of date, even one the AI never sees. */
export async function expireRuleDrafts(workspaceId: string, contact: string) {
    await db
        .update(`whatsapp_ai_drafts?workspace_id=${eq(workspaceId)}&contact=${eq(contact)}&status=in.(pending,scheduled)&action=in.(${RULE_DRAFT_ACTIONS.join(",")})`, {
            status: "expired",
            decided_at: new Date().toISOString(),
        })
        .catch(() => undefined);
}

/** `ownWords`: a reaction, a WhatsApp notice or their phone's away message doesn't count. */
async function customerWroteSince(workspaceId: string, contact: string, since: string, ownWords = false): Promise<boolean> {
    const rows = await db
        .get<{ id: string; body?: string | null; message_type?: string | null; meta?: { reply?: { group?: string } } | null }[]>(
            `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&direction=eq.inbound&contact=${eq(contact)}&sent_at=gt.${encodeURIComponent(since)}&select=id,body,message_type,meta&limit=20`,
        )
        .catch(() => []);
    // a "thanks" while a reply waits for its time doesn't answer it
    return ownWords ? rows.some((r) => !isNotAReply(r.message_type || "") && r.meta?.reply?.group !== "auto") : rows.some((r) => !isShortAck(r.body || "") || asksSomething(r.body));
}

/** Meta's daily limit matters only for writing to someone outside their 24-hour window. */
async function templateMustWait(workspaceId: string, contact: string, template: RuleTemplate): Promise<boolean> {
    if (computeWhatsAppWindow(await lastInboundAt(workspaceId, contact)).windowOpen) return false;
    return !(await hasTemplateRoom(workspaceId, contact, template.connectionId));
}

export type DraftDecision = { ok: true; sent: boolean } | { ok: false; status: number; error: string };

/** A person sends (optionally edited) or dismisses a pending draft. */
export async function decideDraft(input: { workspaceId: string; id: string; send: boolean; text?: string; email: string }): Promise<DraftDecision> {
    const [d] = await db.get<AiDraft[]>(`whatsapp_ai_drafts?workspace_id=${eq(input.workspaceId)}&id=${eq(input.id)}&select=${COLS}&limit=1`).catch(() => []);
    if (!d) return { ok: false, status: 404, error: "That draft isn't there any more." };
    if (d.status !== "pending" && d.status !== "scheduled") return { ok: false, status: 409, error: "That draft was already handled." };
    const now = new Date().toISOString();
    if (!input.send) {
        await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: "dismissed", decided_at: now, decided_by_email: input.email });
        return { ok: true, sent: false };
    }
    // a template goes as Meta approved it, whatever was typed
    const template = d.template ?? null;
    const text = (template ? d.body : (input.text ?? d.body)).trim();
    if (!text) return { ok: false, status: 400, error: "The reply is empty." };
    if (isRuleDraft(d)) {
        // they may have opted out by e-mail since; a person sending by hand is otherwise their own judge
        const may = await mayContact(restStore, { workspaceId: input.workspaceId, channel: "whatsapp", phone: d.contact, leadId: d.lead_id, afterReply: true });
        if (!may.ok && may.reason === "opted_out") return { ok: false, status: 409, error: may.message };
    }
    if (template && (await templateMustWait(input.workspaceId, d.contact, template))) return { ok: false, status: 429, error: "Today's WhatsApp messaging limit for this number is used up. Try again tomorrow." };
    const res = await sendWhatsApp({
        workspaceId: input.workspaceId,
        to: d.contact,
        ...(template ? { template, connectionId: template.connectionId } : { text }),
        leadId: d.lead_id,
        meta: { ai: true, trigger: d.trigger_id, approved_by: input.email, edited: text !== d.body.trim() },
    });
    if (!res.ok) return { ok: false, status: res.status, error: res.error };
    await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: "sent", body: text, decided_at: now, decided_by_email: input.email });
    await expireOpenDrafts(input.workspaceId, d.contact, d.id);
    return { ok: true, sent: true };
}

/** A follow-up or template that now needs a person has no message of theirs arriving, so it says so itself. */
async function tellTeam(d: AiDraft & { workspace_id: string }, needs: "draft" | "unanswered", why: "followup_due" | "failed") {
    try {
        const [m] = d.inbound_message_id
            ? await db.get<{ body: string | null; contact_name: string | null; campaign_id: string | null }[]>(`channel_messages?id=${eq(d.inbound_message_id)}&select=body,contact_name,campaign_id&limit=1`)
            : [];
        const { notifyWhatsAppReply } = await import("./notify");
        await notifyWhatsAppReply({ workspaceId: d.workspace_id, messageId: d.inbound_message_id ?? d.id, contact: d.contact, name: m?.contact_name ?? null, text: m?.body || d.body, campaignId: m?.campaign_id ?? null, needsPerson: needs, why, trigger: d.trigger_name });
    } catch (e) {
        console.error("[whatsapp/ai-drafts] alert failed:", (e as Error)?.message);
    }
}

/** Sends scheduled replies that are due, from the WhatsApp tick. Out-of-date ones expire instead. */
export async function sendDueDrafts(limit = 25): Promise<{ sent: number; expired: number }> {
    const due = await db
        .get<(AiDraft & { workspace_id: string })[]>(
            `whatsapp_ai_drafts?status=eq.scheduled&send_at=lte.${encodeURIComponent(new Date().toISOString())}&select=${COLS}&order=send_at.asc&limit=${limit}`,
        )
        .catch(() => []);
    let sent = 0;
    let expired = 0;
    for (const d of due) {
        // claim it first so two ticks never send the same reply
        const claimed = await db
            .update<AiDraft[]>(`whatsapp_ai_drafts?id=${eq(d.id)}&status=eq.scheduled`, { status: "sent", decided_at: new Date().toISOString() })
            .catch(() => [] as AiDraft[]);
        if (Array.isArray(claimed) && claimed.length === 0) continue;
        const rule = isRuleDraft(d);
        const later = () => db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: "scheduled", send_at: new Date(Date.now() + 3600_000).toISOString(), decided_at: null });
        let stale = Boolean(await activeHold(d.workspace_id, d.contact)) || (await customerWroteSince(d.workspace_id, d.contact, d.created_at, rule));
        if (!stale && rule) {
            // opted out anywhere, or replied on another channel since this was set up
            const may = await mayContact(restStore, { workspaceId: d.workspace_id, channel: "whatsapp", phone: d.contact, leadId: d.lead_id, enrolledAt: d.created_at, stopOnReply: true }).catch(() => null);
            if (!may) {
                await later();
                continue;
            }
            stale = !may.ok;
        }
        if (stale) {
            await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: "expired" });
            expired++;
            continue;
        }
        // "approve first" switched on, the rule switched off, or outside office hours: a person decides
        const { loadAiSetup, withinHours } = await import("./ai-reply");
        const setup = await loadAiSetup(d.workspace_id).catch(() => null);
        if (!setup && rule) {
            await later();
            continue;
        }
        const ruleOff = setup && d.trigger_id && !setup.config.triggers.some((t) => t.id === d.trigger_id && t.enabled && (!rule || t.action === d.action));
        if (setup && (setup.config.requireApprovalFirst || ruleOff || !withinHours(setup.config))) {
            await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: "pending", send_at: null, decided_at: null });
            if (rule) await tellTeam(d, "draft", "followup_due");
            continue;
        }
        const template = d.template ?? null;
        if (template && (await templateMustWait(d.workspace_id, d.contact, template).catch(() => true))) {
            await later();
            continue;
        }
        const res = await sendWhatsApp({
            workspaceId: d.workspace_id,
            to: d.contact,
            ...(template ? { template, connectionId: template.connectionId } : { text: d.body }),
            leadId: d.lead_id,
            meta: { ai: true, trigger: d.trigger_id, scheduled: true },
        });
        if (res.ok) sent++;
        else {
            await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: res.code === "whatsapp_window_closed" ? "expired" : "failed", error: res.error.slice(0, 300) });
            if (rule) await tellTeam(d, "unanswered", "failed");
        }
    }
    return { sent, expired };
}
