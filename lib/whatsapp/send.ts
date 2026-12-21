/**
 * Sends one WhatsApp message (template or free text) and logs it to channel_messages.
 * Free text only inside Meta's 24-hour window after the contact's last message; templates any time.
 * Opted-out numbers (global_blocklist type 'phone') are never messaged.
 */
import { db, eq, storage } from "@/lib/supabase/admin";
import { computeWhatsAppWindow, type WhatsAppWindowStatus } from "./inbound";
import { graph, MetaApiError, redactSecrets, toE164, toWhatsAppDigits } from "./meta";
import { resolveSender } from "./connections";
import { describeFailure, type FailureCategory } from "./failures";
import { MEDIA_BUCKET } from "./template-builder";

/** Remembers what Meta told us about a lead's number, so campaigns stop trying a number that can't get messages. */
export async function markLeadWhatsAppStatus(workspaceId: string, contactE164: string, category: FailureCategory | "reachable") {
    const status =
        category === "reachable" ? "reachable" : category === "not_on_whatsapp" ? "not_on_whatsapp" : category === "marketing_opt_out" ? "marketing_opt_out" : category === "invalid" ? "invalid" : null;
    if (!status) return;
    const filter = `leads?workspace_id=${eq(workspaceId)}&phone_e164=${eq(contactE164)}`;
    // "reachable" never overwrites a stronger signal set earlier
    await db.update(status === "reachable" ? `${filter}&whatsapp_status=is.null` : filter, { whatsapp_status: status, whatsapp_status_at: new Date().toISOString() });
}

export type SendWhatsAppInput = {
    workspaceId: string;
    to: string;
    text?: string;
    template?: { name: string; language?: string; bodyParams?: string[] };
    leadId?: string | null;
    campaignId?: string | null;
    campaignLeadId?: string | null;
    contactName?: string | null;
    /** Extra fields saved with the message (e.g. { ai: true, trigger }). */
    meta?: Record<string, unknown>;
    /** Send from this number of the workspace (a campaign's choice). Otherwise the contact's last number, else the default. */
    connectionId?: string | null;
    /** Skip the opt-out and window checks the caller has just done itself. */
    prechecked?: { optedOut: false; windowOpen: boolean };
};

export type SendWhatsAppResult =
    | { ok: true; wamid: string | null; fallbackUsed: boolean; messageId: string | null }
    | { ok: false; status: number; code: string; error: string; window?: WhatsAppWindowStatus; metaCode?: number | null };

/** Last message the contact sent us, for the 24-hour window. */
export async function lastInboundAt(workspaceId: string, contactE164: string): Promise<string | null> {
    const rows = await db.get<{ sent_at: string }[]>(
        `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&direction=eq.inbound&contact=${eq(contactE164)}&select=sent_at&order=sent_at.desc&limit=1`,
    );
    return rows[0]?.sent_at ?? null;
}

export async function isPhoneOptedOut(workspaceId: string, contactE164: string): Promise<boolean> {
    const rows = await db.get<{ id: string; resubscribed_at: string | null }[]>(
        `global_blocklist?workspace_id=${eq(workspaceId)}&type=eq.phone&value=${eq(contactE164)}&select=id,resubscribed_at&limit=1`,
    );
    return !!rows[0] && !rows[0].resubscribed_at;
}

/**
 * A template with an image, video or document header needs that file on every send: attach the copy
 * kept when the template was built, through a link that works for an hour.
 */
async function templateHeaderMedia(connectionId: string, name: string, language: string): Promise<Record<string, unknown> | null> {
    const [t] = await db
        .get<{ header_format?: string | null; header_media_path?: string | null }[]>(
            `whatsapp_templates?connection_id=${eq(connectionId)}&name=${eq(name)}&language=${eq(language)}&select=*&limit=1`,
        )
        .catch(() => []);
    const format = String(t?.header_format || "").toUpperCase();
    if (!t?.header_media_path || !["IMAGE", "VIDEO", "DOCUMENT"].includes(format)) return null;
    const link = await storage.signedUrl(MEDIA_BUCKET, t.header_media_path, 3600).catch(() => null);
    if (!link) return null;
    const kind = format.toLowerCase();
    return { type: kind, [kind]: { link, ...(kind === "document" ? { filename: t.header_media_path.split("/").pop() } : {}) } };
}

export async function sendWhatsApp(input: SendWhatsAppInput): Promise<SendWhatsAppResult> {
    const digits = toWhatsAppDigits(input.to);
    const contact = toE164(input.to);
    if (!digits || !contact) return { ok: false, status: 400, code: "invalid_number", error: "That isn't a valid WhatsApp number." };
    if (!input.text && !input.template) return { ok: false, status: 400, code: "empty", error: "Nothing to send." };

    // the three lookups don't depend on each other
    const needWindow = Boolean(input.text && !input.template);
    const [optedOut, lastIn, senderRes] = await Promise.all([
        input.prechecked ? Promise.resolve(false) : isPhoneOptedOut(input.workspaceId, contact),
        needWindow && !input.prechecked ? lastInboundAt(input.workspaceId, contact) : Promise.resolve(null),
        resolveSender(input.workspaceId, { connectionId: input.connectionId, contact }),
    ]);
    if (optedOut) {
        return { ok: false, status: 409, code: "opted_out", error: "This number opted out of WhatsApp messages." };
    }
    if (needWindow) {
        const window = input.prechecked ? null : computeWhatsAppWindow(lastIn);
        if (input.prechecked ? !input.prechecked.windowOpen : !window!.windowOpen) {
            return {
                ok: false,
                status: 409,
                code: "whatsapp_window_closed",
                error: "Free-text replies can only go out within 24 hours of the contact's last message. Use an approved template instead.",
                ...(window ? { window } : {}),
            };
        }
    }
    if (!senderRes.ok) return { ok: false, status: 503, code: "not_configured", error: senderRes.error };
    const sender = senderRes.sender;

    const payload: Record<string, unknown> = { messaging_product: "whatsapp", recipient_type: "individual", to: digits };
    if (input.template) {
        const params = (input.template.bodyParams ?? []).map((t) => ({ type: "text", text: String(t ?? "").slice(0, 1000) || "-" }));
        const components: Record<string, unknown>[] = [];
        const header = sender.connection ? await templateHeaderMedia(sender.connection.id, input.template.name, input.template.language || "en") : null;
        if (header) components.push({ type: "header", parameters: [header] });
        if (params.length) components.push({ type: "body", parameters: params });
        payload.type = "template";
        payload.template = {
            name: input.template.name,
            language: { code: input.template.language || "en" },
            ...(components.length ? { components } : {}),
        };
    } else {
        payload.type = "text";
        payload.text = { preview_url: false, body: String(input.text).slice(0, 4096) };
    }

    let wamid: string | null = null;
    let error: string | null = null;
    let metaCode: number | null = null;
    try {
        const res = await graph<{ messages?: { id?: string }[] }>(`${encodeURIComponent(sender.phoneNumberId)}/messages`, sender.token, { method: "POST", body: payload });
        wamid = res.messages?.[0]?.id ?? null;
    } catch (e) {
        error = e instanceof MetaApiError ? e.message : "Could not reach Meta.";
        metaCode = e instanceof MetaApiError && typeof e.code === "number" ? e.code : null;
    }

    const row = {
        workspace_id: input.workspaceId,
        channel: "whatsapp",
        direction: "outbound",
        status: error ? "failed" : "sent",
        lead_id: input.leadId ?? null,
        campaign_id: input.campaignId ?? null,
        campaign_lead_id: input.campaignLeadId ?? null,
        contact,
        contact_name: input.contactName ?? null,
        sender: sender.displayPhoneNumber || sender.phoneNumberId,
        body: input.template ? `[template ${input.template.name}] ${(input.template.bodyParams ?? []).join(" | ")}` : input.text,
        thread_id: contact,
        provider_message_id: wamid,
        error,
        message_type: input.template ? "template" : "text",
        connection_id: sender.connection?.id ?? null,
        fallback_used: sender.isFallback,
        meta: {
            ...(input.meta ?? {}),
            phone_number_id: sender.phoneNumberId,
            ...(input.template ? { template: input.template.name } : {}),
            ...(error ? { error_code: metaCode, failure_category: describeFailure(metaCode, error).category } : {}),
        },
    };
    const inserted = await db.insert<{ id: string }[]>("channel_messages", row).catch((e) => {
        console.error("[whatsapp/send] log failed:", redactSecrets(e?.message));
        return [] as { id: string }[];
    });

    if (error) {
        const info = describeFailure(metaCode, error);
        if (info.stopLead) await markLeadWhatsAppStatus(input.workspaceId, contact, info.category).catch(() => undefined);
        return { ok: false, status: 502, code: "meta_error", error, metaCode };
    }
    return { ok: true, wamid, fallbackUsed: sender.isFallback, messageId: inserted[0]?.id ?? null };
}
