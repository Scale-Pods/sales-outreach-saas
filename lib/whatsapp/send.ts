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
import { campaignBlockers, joinReasons, sendBlockers, sendComponents, trackedButtons, type MetaTemplateShape, type RawMetaComponent } from "./meta-template";
import { createLinks } from "./clicks";
import { CHAT_BUCKET, type ChatMedia } from "./media-rules";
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
    /** bodyParams: one value per slot of the template (lib/whatsapp/meta-template.ts), body variables first. */
    template?: { name: string; language?: string; bodyParams?: string[] };
    /** A file a person attached in a chat, already in private storage. Like text, only inside the 24-hour window. */
    media?: ChatMedia;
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
 * Marks their message read and shows "typing…" on their phone. Meta takes it away when our reply
 * arrives, or by itself after 25 seconds, so a reply that never comes can't leave it hanging. Call it
 * only when a reply is about to be written. Never throws: the reply matters, the dots don't.
 */
export async function showTyping(workspaceId: string, contact: string, wamid: string, connectionId?: string | null): Promise<boolean> {
    try {
        const sender = await resolveSender(workspaceId, { connectionId, contact });
        if (!sender.ok) return false;
        await graph(`${encodeURIComponent(sender.sender.phoneNumberId)}/messages`, sender.sender.token, {
            method: "POST",
            body: { messaging_product: "whatsapp", status: "read", message_id: wamid, typing_indicator: { type: "text" } },
        });
        return true;
    } catch (e: any) {
        console.error("[whatsapp/send] typing indicator:", redactSecrets(e?.message));
        return false;
    }
}

type TemplateInfo = {
    /** Meta's layout, when it's stored: the send is then built from it */
    shape: MetaTemplateShape | null;
    /** the saved file of a media header, as a send parameter */
    media: Record<string, unknown> | null;
    category: string | null;
    blocked: string | null;
    /** where each counted button leads, by button position */
    links: Record<number, string>;
};

/**
 * What sending a template needs: its layout, and for an image, video or document header the copy of
 * the file kept when the template was built, through a link that works for an hour.
 */
async function templateInfo(connectionId: string, name: string, language: string, inCampaign: boolean): Promise<TemplateInfo> {
    const [t] = await db
        .get<{ category?: string | null; header_format?: string | null; header_media_path?: string | null; components?: RawMetaComponent[] | null; parameter_format?: string | null; tracked_links?: Record<string, string> | null }[]>(
            `whatsapp_templates?connection_id=${eq(connectionId)}&name=${eq(name)}&language=${eq(language)}&select=*&limit=1`,
        )
        .catch(() => []);
    const category = t?.category ? String(t.category).toUpperCase() : null;
    const shape = t?.components?.length ? { components: t.components, category, parameterFormat: t.parameter_format } : null;
    const format = String(t?.header_format || "").toUpperCase();
    const reasons = shape ? (inCampaign ? campaignBlockers(shape) : sendBlockers(shape)) : [];
    const hasMedia = ["IMAGE", "VIDEO", "DOCUMENT"].includes(format);
    if (hasMedia && !t?.header_media_path) reasons.push(`its ${format.toLowerCase()} header was made outside this app, so there's no file to send`);
    const links: Record<number, string> = {};
    for (const i of trackedButtons(shape?.components)) {
        const to = t?.tracked_links?.[String(i)];
        if (to) links[i] = to;
        else reasons.push("the page its counted button opens isn't saved in this app");
    }
    if (reasons.length) return { shape, media: null, category, links, blocked: `${name} can't be sent from this app, because ${joinReasons(reasons)}.` };
    const link = hasMedia ? await storage.signedUrl(MEDIA_BUCKET, t!.header_media_path!, 3600).catch(() => null) : null;
    if (!link) return { shape, media: null, category, links, blocked: null };
    const kind = format.toLowerCase();
    return { shape, media: { type: kind, [kind]: { link, ...(kind === "document" ? { filename: t!.header_media_path!.split("/").pop() } : {}) } }, category, links, blocked: null };
}

/**
 * Marketing templates go through Meta's Marketing Messages API (POST /{number}/marketing_messages).
 * Meta stops marketing messages on Cloud API on 13 October 2027, and accounts created after 13 April
 * 2027 can't send them on Cloud API at all (Meta, "Marketing Messages API for WhatsApp"). The payload
 * is the same; with product_policy CLOUD_API_FALLBACK Meta itself falls back to Cloud API for a
 * business that hasn't onboarded. If the endpoint refuses the call outright (our Meta app not onboarded
 * to it yet), the message goes to /messages instead and the number skips the new endpoint for an hour.
 * WHATSAPP_MM_API=off turns this off.
 */
const MM_SKIP_MS = 60 * 60_000;
const mmSkipUntil = new Map<string, number>();
const MM_REFUSED = new Set([1, 2, 3, 10, 100, 200, 131005, 131051]);
/** Forgets which numbers the new endpoint refused (after onboarding, and in tests). */
export const resetMarketingRoute = () => mmSkipUntil.clear();
const mmEnabled = () => String(process.env.WHATSAPP_MM_API || "").toLowerCase() !== "off";

export async function sendWhatsApp(input: SendWhatsAppInput): Promise<SendWhatsAppResult> {
    const digits = toWhatsAppDigits(input.to);
    const contact = toE164(input.to);
    if (!digits || !contact) return { ok: false, status: 400, code: "invalid_number", error: "That isn't a valid WhatsApp number." };
    if (!input.text && !input.template && !input.media) return { ok: false, status: 400, code: "empty", error: "Nothing to send." };

    // the three lookups don't depend on each other
    const needWindow = Boolean((input.text || input.media) && !input.template);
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
    let marketing = false;
    if (input.template) {
        const values = (input.template.bodyParams ?? []).map((t) => String(t ?? ""));
        const info: TemplateInfo = sender.connection
            ? await templateInfo(sender.connection.id, input.template.name, input.template.language || "en", Boolean(input.campaignId))
            : { shape: null, media: null, category: null, blocked: null, links: {} };
        if (info.blocked) return { ok: false, status: 409, code: "template_unsupported", error: info.blocked };
        marketing = info.category === "MARKETING";
        let components: Record<string, unknown>[];
        if (info.shape) {
            let tokens: Record<number, string> = {};
            if (Object.keys(info.links).length) {
                try {
                    tokens = await createLinks({ workspaceId: input.workspaceId, contact, leadId: input.leadId, campaignId: input.campaignId, campaignLeadId: input.campaignLeadId, stepOrder: typeof input.meta?.step_order === "number" ? input.meta.step_order : null }, info.links);
                } catch (e: any) {
                    console.error("[whatsapp/send] click link:", redactSecrets(e?.message));
                    return { ok: false, status: 503, code: "not_configured", error: "The link that counts clicks couldn't be saved, so nothing was sent." };
                }
            }
            const built = sendComponents(info.shape, values, info.media, tokens);
            if ("missing" in built) return { ok: false, status: 400, code: "template_unsupported", error: `${input.template.name} needs ${built.missing}.` };
            components = built.components;
        } else {
            // no stored layout (ScalePods' shared line, or not read from Meta yet): the values are the body's
            components = [
                ...(info.media ? [{ type: "header", parameters: [info.media] }] : []),
                ...(values.length ? [{ type: "body", parameters: values.map((t) => ({ type: "text", text: t.slice(0, 1000) || "-" })) }] : []),
            ];
        }
        payload.type = "template";
        payload.template = {
            name: input.template.name,
            language: { code: input.template.language || "en" },
            ...(components.length ? { components } : {}),
        };
    } else if (input.media) {
        const m = input.media;
        const link = await storage.signedUrl(CHAT_BUCKET, m.path, 3600).catch(() => null);
        if (!link) return { ok: false, status: 404, code: "empty", error: "That file didn't arrive. Attach it again." };
        payload.type = m.kind;
        payload[m.kind] = {
            link,
            // Meta takes no caption on audio, and a file name only on documents
            ...(m.caption && m.kind !== "audio" ? { caption: m.caption.slice(0, 1024) } : {}),
            ...(m.kind === "document" && m.filename ? { filename: m.filename.slice(0, 240) } : {}),
        };
    } else {
        payload.type = "text";
        payload.text = { preview_url: false, body: String(input.text).slice(0, 4096) };
    }

    let wamid: string | null = null;
    let error: string | null = null;
    let metaCode: number | null = null;
    let route: "cloud_api" | "mm_api" = "cloud_api";
    const number = encodeURIComponent(sender.phoneNumberId);
    if (marketing && mmEnabled() && !sender.isFallback && (mmSkipUntil.get(sender.phoneNumberId) ?? 0) < Date.now()) {
        try {
            const res = await graph<{ messages?: { id?: string }[] }>(`${number}/marketing_messages`, sender.token, {
                method: "POST",
                body: { ...payload, product_policy: "CLOUD_API_FALLBACK" },
            });
            wamid = res.messages?.[0]?.id ?? null;
            route = "mm_api";
        } catch (e) {
            const code = e instanceof MetaApiError && typeof e.code === "number" ? e.code : null;
            if (!(e instanceof MetaApiError) || (code !== null && !MM_REFUSED.has(code)) || (code === null && e.status < 400)) {
                // a real answer about this message (opted out, not on WhatsApp...): don't send it twice
                error = e instanceof MetaApiError ? e.message : "Could not reach Meta.";
                metaCode = code;
                route = "mm_api";
            } else mmSkipUntil.set(sender.phoneNumberId, Date.now() + MM_SKIP_MS);
        }
    }
    if (route === "cloud_api") {
        try {
            const res = await graph<{ messages?: { id?: string }[] }>(`${number}/messages`, sender.token, { method: "POST", body: payload });
            wamid = res.messages?.[0]?.id ?? null;
        } catch (e) {
            error = e instanceof MetaApiError ? e.message : "Could not reach Meta.";
            metaCode = e instanceof MetaApiError && typeof e.code === "number" ? e.code : null;
        }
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
        body: input.template ? `[template ${input.template.name}] ${(input.template.bodyParams ?? []).join(" | ")}` : input.media ? input.media.caption || input.media.filename || `Sent ${input.media.kind}` : input.text,
        thread_id: contact,
        provider_message_id: wamid,
        error,
        message_type: input.template ? "template" : (input.media?.kind ?? "text"),
        connection_id: sender.connection?.id ?? null,
        fallback_used: sender.isFallback,
        meta: {
            ...(input.meta ?? {}),
            phone_number_id: sender.phoneNumberId,
            ...(input.template ? { route } : {}),
            ...(input.template ? { template: input.template.name } : {}),
            ...(input.media ? { media_path: input.media.path, media_mime: input.media.mime, media_filename: input.media.filename ?? null, ...(input.media.caption ? { caption: input.media.caption } : {}) } : {}),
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
