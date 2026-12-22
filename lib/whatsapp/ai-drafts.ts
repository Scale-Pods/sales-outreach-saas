/**
 * AI replies that wait: a draft for a person to approve, or a reply scheduled by a trigger's delay.
 * The email Reply Agent keeps the same two kinds in ai_drafts; WhatsApp keeps its own table so neither
 * channel touches the other's rows (11_ai_drafts_and_takeover.sql).
 *
 * A draft only ever goes out if, at that moment, the 24-hour window is open, no person has taken over the
 * chat, the contact hasn't opted out and the customer hasn't written again since (a newer message gets
 * its own reply, so the older draft is out of date).
 */
import { db, eq } from "@/lib/supabase/admin";
import { activeHold } from "./holds";
import { isPhoneOptedOut, sendWhatsApp } from "./send";
import { dailyLimitRemaining, type TriggerTemplatePayload } from "./trigger-actions";

export type AiDraft = {
    id: string;
    contact: string;
    lead_id: string | null;
    inbound_message_id: string | null;
    trigger_id: string | null;
    trigger_name: string | null;
    action: string;
    body: string;
    template?: TriggerTemplatePayload | null;
    status: "pending" | "scheduled" | "sent" | "dismissed" | "expired" | "failed";
    send_at: string | null;
    created_at: string;
};
const COLS_BASE = "id,contact,lead_id,inbound_message_id,trigger_id,trigger_name,action,body,status,send_at,created_at";
const COLS = `${COLS_BASE},template`;
const isMissingTemplateCol = (e: unknown) => /42703|column.*template/i.test(String((e as { message?: string })?.message ?? e ?? ""));

/** Saves a draft. Null when the table isn't there yet or this inbound message already has one. */
export async function saveDraft(input: {
    workspaceId: string;
    contact: string;
    leadId: string | null;
    inboundMessageId: string | null;
    trigger: { id: string; name: string; action: string } | null;
    body: string;
    template?: TriggerTemplatePayload | null;
    sendAt?: string | null;
}): Promise<AiDraft | null> {
    const payload: Record<string, unknown> = {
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
        ...(input.template ? { template: input.template } : {}),
    };
    try {
        const [row] = await db.insert<AiDraft[]>("whatsapp_ai_drafts", payload);
        return row ?? null;
    } catch (e) {
        if (input.template && isMissingTemplateCol(e)) {
            delete payload.template;
            try {
                const [row] = await db.insert<AiDraft[]>("whatsapp_ai_drafts", payload);
                return row ?? null;
            } catch {
                return null;
            }
        }
        return null; // duplicate webhook, or the migration hasn't run
    }
}

/** The drafts still open for one contact, newest first. */
export async function openDrafts(workspaceId: string, contact: string): Promise<AiDraft[]> {
    return db
        .get<AiDraft[]>(`whatsapp_ai_drafts?workspace_id=${eq(workspaceId)}&contact=${eq(contact)}&status=in.(pending,scheduled)&select=${COLS}&order=created_at.desc&limit=5`)
        .catch(() => []);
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

/** Any draft still open for this contact is out of date once the customer writes again or a person replies. */
export async function expireOpenDrafts(workspaceId: string, contact: string, except?: string) {
    await db
        .update(`whatsapp_ai_drafts?workspace_id=${eq(workspaceId)}&contact=${eq(contact)}&status=in.(pending,scheduled)${except ? `&id=neq.${encodeURIComponent(except)}` : ""}`, {
            status: "expired",
            decided_at: new Date().toISOString(),
        })
        .catch(() => undefined);
}

async function customerWroteSince(workspaceId: string, contact: string, since: string): Promise<boolean> {
    const rows = await db
        .get<{ id: string }[]>(
            `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&direction=eq.inbound&contact=${eq(contact)}&sent_at=gt.${encodeURIComponent(since)}&select=id&limit=1`,
        )
        .catch(() => []);
    return rows.length > 0;
}

export type DraftDecision = { ok: true; sent: boolean } | { ok: false; status: number; error: string };

/** A person sends (optionally edited) or dismisses a pending draft. */
export async function decideDraft(input: { workspaceId: string; id: string; send: boolean; text?: string; email: string }): Promise<DraftDecision> {
    const [d] = await db
        .get<AiDraft[]>(`whatsapp_ai_drafts?workspace_id=${eq(input.workspaceId)}&id=${eq(input.id)}&select=${COLS}&limit=1`)
        .catch(() => db.get<AiDraft[]>(`whatsapp_ai_drafts?workspace_id=${eq(input.workspaceId)}&id=${eq(input.id)}&select=${COLS_BASE}&limit=1`).catch(() => []));
    if (!d) return { ok: false, status: 404, error: "That draft isn't there any more." };
    if (d.status !== "pending" && d.status !== "scheduled") return { ok: false, status: 409, error: "That draft was already handled." };
    const now = new Date().toISOString();
    if (!input.send) {
        await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: "dismissed", decided_at: now, decided_by_email: input.email });
        return { ok: true, sent: false };
    }
    const text = (input.text ?? d.body).trim();
    const useTemplate = Boolean(d.template && (!input.text || text === d.body.trim()));
    if (!useTemplate && !text) return { ok: false, status: 400, error: "The reply is empty." };
    if (useTemplate) {
        const { remaining } = await dailyLimitRemaining(input.workspaceId);
        if (remaining <= 0) return { ok: false, status: 429, error: "Daily WhatsApp messaging limit reached for this number." };
    }
    const res = await sendWhatsApp({
        workspaceId: input.workspaceId,
        to: d.contact,
        ...(useTemplate && d.template ? { template: d.template } : { text }),
        leadId: d.lead_id,
        meta: { ai: true, trigger: d.trigger_id, approved_by: input.email, edited: text !== d.body.trim() },
    });
    if (!res.ok) return { ok: false, status: res.status, error: res.error };
    await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: "sent", body: text || d.body, decided_at: now, decided_by_email: input.email });
    await expireOpenDrafts(input.workspaceId, d.contact, d.id);
    return { ok: true, sent: true };
}

/** Sends scheduled replies that are due, from the WhatsApp tick. Out-of-date ones expire instead. */
export async function sendDueDrafts(limit = 25): Promise<{ sent: number; expired: number }> {
    const nowIso = new Date().toISOString();
    const due = await db
        .get<(AiDraft & { workspace_id: string })[]>(
            `whatsapp_ai_drafts?status=eq.scheduled&send_at=lte.${encodeURIComponent(nowIso)}&select=${COLS},workspace_id&order=send_at.asc&limit=${limit}`,
        )
        .catch(() =>
            db
                .get<(AiDraft & { workspace_id: string })[]>(
                    `whatsapp_ai_drafts?status=eq.scheduled&send_at=lte.${encodeURIComponent(nowIso)}&select=${COLS_BASE},workspace_id&order=send_at.asc&limit=${limit}`,
                )
                .catch(() => []),
        );
    let sent = 0;
    let expired = 0;
    for (const d of due) {
        // claim it first so two ticks never send the same reply
        const claimed = await db
            .update<AiDraft[]>(`whatsapp_ai_drafts?id=${eq(d.id)}&status=eq.scheduled`, { status: "sent", decided_at: nowIso })
            .catch(() => [] as AiDraft[]);
        if (Array.isArray(claimed) && claimed.length === 0) continue;
        const stale =
            (await activeHold(d.workspace_id, d.contact)) ||
            (await isPhoneOptedOut(d.workspace_id, d.contact)) ||
            (await customerWroteSince(d.workspace_id, d.contact, d.created_at));
        if (stale) {
            await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: "expired" });
            expired++;
            continue;
        }
        if (d.template) {
            const { remaining } = await dailyLimitRemaining(d.workspace_id);
            if (remaining <= 0) {
                await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, {
                    status: "scheduled",
                    send_at: new Date(Date.now() + 3600_000).toISOString(),
                    error: "Daily messaging limit reached; retrying later.",
                });
                continue;
            }
        }
        const res = await sendWhatsApp({
            workspaceId: d.workspace_id,
            to: d.contact,
            ...(d.template ? { template: d.template } : { text: d.body }),
            leadId: d.lead_id,
            meta: { ai: true, trigger: d.trigger_id, scheduled: true },
        });
        if (res.ok) sent++;
        else await db.update(`whatsapp_ai_drafts?id=${eq(d.id)}`, { status: res.code === "whatsapp_window_closed" ? "expired" : "failed", error: res.error.slice(0, 300) });
    }
    return { sent, expired };
}
