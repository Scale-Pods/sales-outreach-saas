import { NextResponse } from "next/server";
import { db, eq } from "@/lib/supabase/admin";
import { metaConfig, redactSecrets, verifyMetaSignature } from "@/lib/whatsapp/meta";
import { connectionByPhoneNumberId } from "@/lib/whatsapp/connections";
import { parseInboundWhatsAppMessage } from "@/lib/whatsapp/inbound";
import { markLeadWhatsAppStatus, sendWhatsApp } from "@/lib/whatsapp/send";
import { holdingReply, loadAiSetup, maybeAutoReply } from "@/lib/whatsapp/ai-reply";
import { expireOpenDrafts, expireRuleDrafts } from "@/lib/whatsapp/ai-drafts";
import { describeFailure } from "@/lib/whatsapp/failures";
import { failurePatch, updateEnrolment } from "@/lib/whatsapp/campaigns";
import { defer } from "@/lib/whatsapp/defer";
import { nextPhoneToTry, orderedLeadPhones, shouldTryNextPhone } from "@/lib/whatsapp/multi-phone";
import { deadNumbers, noNumberLeft } from "@/lib/whatsapp/dead-numbers";
import { notifyWhatsAppReply } from "@/lib/whatsapp/notify";
import { sortReply } from "@/lib/whatsapp/replies";
import { takeAiTurn } from "@/lib/whatsapp/ai-limits";
import {
    MAX_WHATSAPP_WEBHOOK_BYTES,
    canAdvanceMessageStatus,
    isWebhookPayloadTooLarge,
    lowerRankedStatuses,
    verifyTokenMatches,
} from "@/lib/whatsapp/webhook-guard";
import { recordWhatsAppError } from "@/lib/whatsapp/error-tracking";
import { recordReplyInCrm } from "@/lib/whatsapp/crm";
import { keepInboundMedia } from "@/lib/whatsapp/media";
import { noteContactEvent } from "@/lib/outreach/contact";
import { isAutomaticMessage, isNotAReply } from "@/lib/outreach/auto-reply";
import { restStore } from "@/lib/outreach/store";

/**
 * Meta WhatsApp webhook for numbers connected in the sales app.
 * Each of those numbers has its own webhook address pointing here (set when it connects); the shared
 * Meta app's main address belongs to the HR app. Events for numbers that aren't ours are ignored.
 *   GET  → Meta's verify handshake (WHATSAPP_VERIFY_TOKEN)
 *   POST → delivery statuses and incoming messages; checks X-Hub-Signature-256; answers 200, or 500
 *          when an incoming message couldn't be saved, so Meta sends it again
 * Messages and statuses are saved before answering, so a Meta retry never loses one. AI replies and
 * template status updates run after the answer (next/server after()), so Meta isn't kept waiting.
 */
export const dynamic = "force-dynamic";
/** room for the work after the answer: a short wait for more messages, then the AI */
export const maxDuration = 60;

export async function GET(req: Request) {
    const sp = new URL(req.url).searchParams;
    const { verifyToken } = metaConfig();
    if (sp.get("hub.mode") === "subscribe" && verifyTokenMatches(sp.get("hub.verify_token"), verifyToken)) {
        return new NextResponse(sp.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return NextResponse.json({ error: "Verification failed" }, { status: 403 });
}

/** Kinds of message the AI can't read; a sticker or a reaction needs no answer. */
const ATTACHMENTS: Record<string, string> = { image: "photo", video: "video", audio: "voice note", document: "file", location: "location", contacts: "contact card", flow_reply: "form answer" };

const STATUS_MAP: Record<string, string> = { sent: "sent", delivered: "delivered", read: "read", failed: "failed" };
/** An incoming message the database didn't take: answered with a 500 so Meta sends it again. */
class InboundNotSavedError extends Error {}
const ACTIVE_ENROLMENT = "status=in.(pending,queued,sent)";

export async function POST(req: Request) {
    if (isWebhookPayloadTooLarge(req.headers.get("content-length"), undefined, MAX_WHATSAPP_WEBHOOK_BYTES)) {
        return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
    const raw = await req.text();
    if (isWebhookPayloadTooLarge(null, Buffer.byteLength(raw, "utf8"), MAX_WHATSAPP_WEBHOOK_BYTES)) {
        return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
    const { appSecret } = metaConfig();
    if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), appSecret)) {
        return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
    let body: any;
    try {
        body = JSON.parse(raw);
    } catch {
        return NextResponse.json({ status: "ignored" });
    }
    let resend = false;
    for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
        for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
            try {
                if (change?.field === "messages") await handleMessagesChange(change.value ?? {});
                else if (change?.field === "message_template_status_update") {
                    const wabaId = String(entry?.id || "");
                    const value = change.value ?? {};
                    defer(() =>
                        handleTemplateStatus(wabaId, value).catch((e) => {
                            console.error("[webhooks/whatsapp] template status failed:", redactSecrets(e?.message));
                            void recordWhatsAppError({ source: "worker", route: "/api/webhooks/whatsapp#template_status", error: e, metadata: { waba_id: wabaId } });
                        }),
                    );
                }
            } catch (e: any) {
                if (e instanceof InboundNotSavedError) resend = true;
                console.error("[webhooks/whatsapp] change failed:", redactSecrets(e?.message || e));
                void recordWhatsAppError({ source: "worker", route: "/api/webhooks/whatsapp#change", error: e, metadata: { field: change?.field ?? null } });
            }
        }
    }
    if (resend) return NextResponse.json({ error: "Not saved, please send again" }, { status: 500 });
    return NextResponse.json({ status: "ok" });
}

async function handleMessagesChange(val: any) {
    const phoneNumberId = String(val?.metadata?.phone_number_id || "");
    const conn = phoneNumberId ? await connectionByPhoneNumberId(phoneNumberId) : null;
    if (!conn) return; // another tool's number: not ours
    if (conn.status === "disconnected") return;

    for (const st of Array.isArray(val.statuses) ? val.statuses : []) {
        const wamid = String(st?.id || "");
        const next = STATUS_MAP[String(st?.status || "")];
        if (!wamid || !next) continue;
        const rows = await db.get<{ id: string; status: string; meta: any; campaign_lead_id: string | null; contact: string | null }[]>(
            `channel_messages?workspace_id=${eq(conn.workspace_id)}&channel=eq.whatsapp&provider_message_id=${eq(wamid)}&select=id,status,meta,campaign_lead_id,contact&limit=1`,
        );
        const row = rows[0];
        if (!row || !canAdvanceMessageStatus(row.status, next)) continue;
        const allowedPrev = lowerRankedStatuses(next);
        const statusGuard = allowedPrev.length ? `&status=in.(${allowedPrev.join(",")})` : "";
        const errors = Array.isArray(st.errors) ? st.errors : [];
        const metaCode = typeof errors[0]?.code === "number" ? errors[0].code : null;
        const info = next === "failed" ? describeFailure(metaCode, String(errors[0]?.error_data?.details || errors[0]?.message || errors[0]?.title || "")) : null;
        await db.update(`channel_messages?id=${eq(row.id)}${statusGuard}`, {
            status: next,
            ...(info ? { error: info.reason.slice(0, 500) } : {}),
            meta: {
                ...(row.meta || {}),
                ...(st.pricing ? { pricing: st.pricing } : {}),
                ...(errors.length ? { errors: errors.map((e: any) => ({ code: e?.code, title: redactSecrets(e?.title), message: redactSecrets(e?.message) })) } : {}),
                ...(info ? { error_code: info.code, failure_category: info.category } : {}),
            },
        });
        if (row.contact && (next === "delivered" || next === "read")) {
            await markLeadWhatsAppStatus(conn.workspace_id, row.contact, "reachable").catch(() => undefined);
        }
        if (info && row.contact) {
            if (info.stopLead) await markLeadWhatsAppStatus(conn.workspace_id, row.contact, info.category).catch(() => undefined);
            // a campaign step that failed after Meta accepted it: retry the same step later, or mark the lead failed
            if (row.campaign_lead_id) await campaignStepFailed(row.campaign_lead_id, Number(row.meta?.step_order) || null, info, row.contact);
        }
    }

    const names = new Map<string, string>();
    for (const c of Array.isArray(val.contacts) ? val.contacts : []) {
        if (c?.wa_id) names.set(String(c.wa_id), String(c?.profile?.name || ""));
    }
    let notSaved: InboundNotSavedError | null = null;
    for (const m of Array.isArray(val.messages) ? val.messages : []) {
        const parsed = parseInboundWhatsAppMessage(m);
        if (!parsed) continue;
        try {
            await handleInbound(conn.workspace_id, conn.id, conn.display_phone_number || phoneNumberId, parsed, names.get(parsed.fromDigits) || null);
        } catch (e) {
            if (!(e instanceof InboundNotSavedError)) throw e;
            notSaved = e; // the other messages in this delivery are still handled
        }
    }
    if (notSaved) throw notSaved;
}

type LeadName = { id: string; first_name: string | null; last_name: string | null };

async function handleInbound(
    workspaceId: string,
    connectionId: string,
    ourNumber: string,
    msg: NonNullable<ReturnType<typeof parseInboundWhatsAppMessage>>,
    profileName: string | null,
) {
    const contact = `+${msg.fromDigits}`;
    // the lead, and the outbound message it quotes (that message's campaign is the one it answers)
    const recently = new Date(Date.parse(msg.sentAt) - 14 * 86_400_000).toISOString();
    const [byPhone, lastSent, quoted, lastCampaign] = await Promise.all([
        db.get<LeadName[]>(`leads?workspace_id=${eq(workspaceId)}&phone_e164=${eq(contact)}&select=id,first_name,last_name&limit=50`),
        // a campaign may have reached the lead on their second or third number, which isn't phone_e164
        db.get<{ lead_id: string | null; sent_at?: string | null }[]>(
            `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&direction=eq.outbound&contact=${eq(contact)}&lead_id=not.is.null&select=lead_id,sent_at&order=sent_at.desc&limit=1`,
        ),
        msg.replyToWamid
            ? db.get<{ id: string; campaign_id: string | null; campaign_lead_id: string | null }[]>(
                  `channel_messages?workspace_id=${eq(workspaceId)}&provider_message_id=${eq(msg.replyToWamid)}&select=id,campaign_id,campaign_lead_id&limit=1`,
              )
            : Promise.resolve([] as { id: string; campaign_id: string | null; campaign_lead_id: string | null }[]),
        // most people just write back without quoting: that answers the last campaign message they got
        db
            .get<{ campaign_id: string | null; campaign_lead_id: string | null }[]>(
                `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&direction=eq.outbound&contact=${eq(contact)}&campaign_id=not.is.null&status=neq.failed&sent_at=gte.${encodeURIComponent(recently)}&select=campaign_id,campaign_lead_id&order=sent_at.desc&limit=1`,
            )
            .catch(() => []),
    ]).catch((e) => {
        throw new InboundNotSavedError(String(e?.message || e));
    });
    const messagedId = lastSent[0]?.lead_id ?? null;
    const leads =
        messagedId && !byPhone.some((l) => l.id === messagedId)
            ? [...byPhone, ...(await db.get<LeadName[]>(`leads?workspace_id=${eq(workspaceId)}&id=${eq(messagedId)}&select=id,first_name,last_name&limit=1`).catch(() => [] as LeadName[]))]
            : byPhone;
    // the same number can sit on more than one lead: the one we last wrote to is the one answering
    const lead = leads.find((l) => l.id === messagedId) ?? leads[0] ?? null;
    const leadIds = `lead_id=in.(${leads.map((l) => encodeURIComponent(l.id)).join(",")})`;
    const campaignId: string | null = quoted[0]?.campaign_id ?? lastCampaign[0]?.campaign_id ?? null;
    const campaignLeadId: string | null = quoted[0]?.campaign_lead_id ?? (quoted[0]?.campaign_id ? null : (lastCampaign[0]?.campaign_lead_id ?? null));
    // a reaction, a WhatsApp notice, or their phone's own greeting or away message is shown in the
    // inbox and is not the person answering: it stops nothing and the AI doesn't answer it
    const since = lastSent[0]?.sent_at ? (Date.parse(msg.sentAt) - Date.parse(lastSent[0].sent_at)) / 1000 : null;
    const automatic = !msg.isOptOut && !msg.quickReplyPayload && isAutomaticMessage(msg.bodyText, since === null ? null : Math.max(0, since));
    const notAReply = isNotAReply(msg.messageType);
    if (quoted[0] && !automatic && !notAReply) {
        const lower = lowerRankedStatuses("replied");
        await db.update(`channel_messages?id=${eq(quoted[0].id)}&status=in.(${lower.join(",")})`, { status: "replied" }).catch(() => undefined);
    }

    const inserted = await db
        .insert<{ id: string }[]>(
            "channel_messages",
            {
                workspace_id: workspaceId,
                channel: "whatsapp",
                direction: "inbound",
                status: "received",
                lead_id: lead?.id ?? null,
                campaign_id: campaignId,
                campaign_lead_id: campaignLeadId,
                contact,
                contact_name: profileName || [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || null,
                sender: ourNumber,
                body: msg.bodyText,
                thread_id: contact,
                provider_message_id: msg.wamid,
                reply_to_wamid: msg.replyToWamid,
                message_type: msg.messageType,
                connection_id: connectionId,
                sent_at: msg.sentAt,
                meta: { ...(msg.isOptOut ? { reply: { group: "opted_out", intent: "unsubscribe", confidence: 1, urgency: 0, model: "keyword" } } : automatic ? { reply: { group: "auto", intent: "out_of_office", confidence: 1, urgency: 0, model: "keyword" } } : {}), ...(msg.quickReplyPayload ? { quick_reply: msg.quickReplyPayload } : {}), ...(msg.mediaId ? { media_id: msg.mediaId, media_mime: msg.mediaMimeType, media_filename: msg.mediaFilename } : {}) },
            },
        )
        .catch((e: any) => {
            // 23505: Meta retried a message we already have (unique provider_message_id per workspace)
            if (e?.code !== "23505") {
                console.error("[webhooks/whatsapp] inbound log failed:", redactSecrets(e?.message));
                void recordWhatsAppError({ workspaceId, source: "worker", route: "/api/webhooks/whatsapp#inbound_log", error: e, metadata: { connection_id: connectionId, message_type: msg.messageType } });
            }
            if (e?.code !== "23505") throw new InboundNotSavedError(String(e?.message || e));
            return [] as { id: string }[];
        });
    if (!inserted.length) return;

    // a photo, voice note or document: fetched now, since Meta keeps it only for a few days
    if (msg.mediaId) defer(() => keepInboundMedia(workspaceId, inserted[0].id).catch((e) => console.error("[webhooks/whatsapp] media:", redactSecrets(e?.message))));

    if (automatic || notAReply) return;

    const crm = { workspaceId, contact, name: profileName || [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || null, text: msg.bodyText, leadId: lead?.id ?? null, campaignId, campaignLeadId };
    const tellCrm = (extra: { sort: Awaited<ReturnType<typeof sortReply>>; optedOut?: boolean }) =>
        recordReplyInCrm({ ...crm, ...extra }).catch((e) => {
            console.error("[webhooks/whatsapp] CRM update failed:", redactSecrets(e?.message));
            void recordWhatsAppError({ workspaceId, source: "worker", route: "/api/webhooks/whatsapp#crm", error: e, metadata: { message_id: inserted[0].id } });
        });

    if (msg.isOptOut) {
        // confirm first: once the number is blocklisted nothing more can go to it
        await sendWhatsApp({ workspaceId, to: contact, text: "You won't get any more WhatsApp messages from us.", leadId: lead?.id ?? null }).catch(() => null);
        await db.insert(
            "global_blocklist",
            {
                workspace_id: workspaceId,
                value: contact,
                type: "phone",
                reason: "unsubscribed",
                source: msg.messageType === "text" ? "whatsapp_keyword" : "whatsapp_button",
                lead_id: lead?.id ?? null,
                campaign_id: campaignId,
                unsubscribed_at: new Date().toISOString(),
                resubscribed_at: null,
            },
            { upsert: "workspace_id,value" },
        );
        if (lead) await db.update(`campaign_leads?workspace_id=${eq(workspaceId)}&${leadIds}&${ACTIVE_ENROLMENT}`, { status: "unsubscribed", updated_at: new Date().toISOString() });
        // and the same person's email campaigns and other records stop too
        await noteContactEvent(restStore, { workspaceId, channel: "whatsapp", kind: "opt_out", phone: contact, leadId: lead?.id ?? null, campaignId, at: msg.sentAt, key: msg.wamid });
        // anything still waiting to go to them is dropped
        await expireOpenDrafts(workspaceId, contact);
        // saying stop withdraws their agreement to messages
        await db.remove(`whatsapp_opt_ins?workspace_id=${eq(workspaceId)}&phone=${eq(contact)}`).catch(() => undefined);
        defer(async () => void (await tellCrm({ sort: null, optedOut: true })));
        return;
    }

    // a template or follow-up a rule left waiting is out of date now they wrote again
    await expireRuleDrafts(workspaceId, contact);

    // a reply stops the lead's sequences, as an email reply does (campaigns.stop_on_reply)
    if (lead) {
        const now = new Date().toISOString();
        const enrolments = await db.get<{ id: string; campaign_id: string }[]>(
            `campaign_leads?workspace_id=${eq(workspaceId)}&${leadIds}&${ACTIVE_ENROLMENT}&select=id,campaign_id`,
        );
        if (enrolments.length) {
            const campaignIds = [...new Set(enrolments.map((e) => e.campaign_id))];
            const camps = await db
                .get<{ id: string; stop_on_reply: boolean | null }[]>(`campaigns?id=in.(${campaignIds.map(encodeURIComponent).join(",")})&select=id,stop_on_reply`)
                .catch(() => [] as { id: string; stop_on_reply: boolean | null }[]);
            const keepGoing = new Set(camps.filter((c) => c.stop_on_reply === false).map((c) => c.id));
            const stop = enrolments.filter((e) => !keepGoing.has(e.campaign_id)).map((e) => e.id);
            if (stop.length) await db.update(`campaign_leads?id=in.(${stop.map(encodeURIComponent).join(",")})`, { status: "replied", replied_at: now, updated_at: now });
        }
    }

    // recorded for every channel: their other records and campaigns stop too, and later sends are checked against it
    await noteContactEvent(restStore, { workspaceId, channel: "whatsapp", kind: "reply", phone: contact, leadId: lead?.id ?? null, campaignId, campaignLeadId, at: msg.sentAt, key: msg.wamid });

    // after Meta has its answer: the AI acts on the message first (reply, draft, handoff), then one e-mail
    // alert goes out, for a positive, keyword-matched or (if chosen) any reply, or because a person is needed
    if (msg.bodyText) {
        const messageId = inserted[0].id;
        const text = msg.bodyText;
        const name = profileName || [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || null;
        const written = msg.messageType === "text" || Boolean(msg.quickReplyPayload);
        // a voice note, photo or file: the AI reads only what was typed with it, if anything
        // a kind of message the app doesn't know is still someone writing
        const attachment = written || msg.messageType === "sticker" ? undefined : (ATTACHMENTS[msg.messageType] ?? "message");
        const words = written ? text : msg.caption;
        defer(async () => {
            // sorted once, by the same model as email replies; the AI, the alert and the analytics page use it
            // past the daily count for one person (a bot, a flood), words are matched without a model
            const classify = Boolean(words) && (await takeAiTurn(workspaceId, "sorts", contact)).ok;
            const sort = classify ? await sortReply({ workspaceId, messageId, contact, text: words, receivedAt: msg.sentAt }).catch(() => null) : null;
            await tellCrm({ sort });
            // a tap on a reply button is an answer too, not only typed words
            const ai = written || attachment
                ? await maybeAutoReply(workspaceId, contact, words, lead?.id ?? null, messageId, sort, { classify, typing: { wamid: msg.wamid, connectionId }, attachment }).catch(async (e) => {
                      console.error("[webhooks/whatsapp] AI reply failed:", redactSecrets(e?.message));
                      void recordWhatsAppError({ workspaceId, source: "worker", route: "/api/webhooks/whatsapp#ai_reply", error: e, metadata: { message_id: messageId } });
                      const told = await tellThemTheTeamHasIt(workspaceId, contact, lead?.id ?? null, msg.sentAt);
                      return { needsPerson: "unanswered" as const, why: "failed" as const, trigger: null, told };
                  })
                : null;
            await notifyWhatsAppReply({ workspaceId, messageId, contact, name, text, campaignId, needsPerson: ai?.needsPerson ?? null, why: ai?.why ?? null, trigger: ai?.trigger ?? null, told: ai?.told, sorted: sort?.sorted ?? null }).catch((e) => {
                console.error("[webhooks/whatsapp] reply alert failed:", redactSecrets(e?.message));
                void recordWhatsAppError({ workspaceId, source: "worker", route: "/api/webhooks/whatsapp#reply_alert", error: e, metadata: { message_id: messageId } });
            });
        });
    }
}

/** The AI broke on their message: they are still told, if the workspace's AI is set up to send by itself. */
async function tellThemTheTeamHasIt(workspaceId: string, contact: string, leadId: string | null, since: string): Promise<boolean> {
    try {
        const setup = await loadAiSetup(workspaceId);
        return setup.saved ? await holdingReply(workspaceId, contact, leadId, setup.config, since) : false;
    } catch {
        return false;
    }
}

async function campaignStepFailed(campaignLeadId: string, stepOrder: number | null, info: ReturnType<typeof describeFailure>, contact: string) {
    const [en] = await db.get<{ id: string; campaign_id: string; lead_id: string; status: string; current_step_order: number; retry_count?: number | null; tried_phones?: string[] | null }[]>(`campaign_leads?id=${eq(campaignLeadId)}&select=*&limit=1`);
    if (!en || !["sent", "pending", "queued"].includes(en.status)) return; // replied, unsubscribed or already failed: leave it
    const step = stepOrder ?? Math.max(1, en.current_step_order - 1);
    if (info.stopLead && shouldTryNextPhone(info.category)) {
        // this number can't get WhatsApp: send the same step to the lead's next number, if there is one
        const [lead] = await db.get<any[]>(`leads?id=${eq(en.lead_id)}&select=*&limit=1`);
        const numbers = lead ? orderedLeadPhones(lead) : [contact];
        const known = lead ? await deadNumbers(lead.workspace_id, numbers).catch(() => new Set<string>()) : new Set<string>();
        const tried = [...new Set([...(en.tried_phones ?? []), contact, ...numbers.filter((n) => known.has(n))])];
        const next = lead ? nextPhoneToTry(lead, tried) : null;
        if (next) {
            const now = new Date().toISOString();
            await updateEnrolment(`id=${eq(en.id)}`, {
                status: step > 1 ? "sent" : "pending",
                current_step_order: step,
                next_send_at: now,
                tried_phones: tried,
                last_error: `${contact} isn't on WhatsApp. Trying ${next} next.`,
                updated_at: now,
            });
            await keepRunning(en.campaign_id);
            return;
        }
        await updateEnrolment(`id=${eq(en.id)}`, { ...failurePatch(info, { ...en, current_step_order: step }), last_error: noNumberLeft(numbers.length), tried_phones: tried });
        return;
    }
    const patch = failurePatch(info, { ...en, current_step_order: step });
    await updateEnrolment(`id=${eq(en.id)}`, patch);
    if (patch.next_send_at) await keepRunning(en.campaign_id);
}

/** The last message of a campaign failed after the campaign was marked finished: it runs again to send it. */
async function keepRunning(campaignId: string) {
    await db.update(`campaigns?id=${eq(campaignId)}&status=eq.completed`, { status: "active", updated_at: new Date().toISOString() }).catch(() => undefined);
}

async function handleTemplateStatus(wabaId: string, val: any) {
    const name = String(val?.message_template_name || "");
    if (!wabaId || !name.startsWith("sales_")) return;
    const conns = await db.get<{ id: string }[]>(`whatsapp_connections?waba_id=${eq(wabaId)}&select=id`);
    if (!conns.length) return;
    // a decision is about one language of the template, not every language with that name
    const language = String(val?.message_template_language || "");
    await db.update(`whatsapp_templates?connection_id=in.(${conns.map((c) => encodeURIComponent(c.id)).join(",")})&name=${eq(name)}${language ? `&language=${eq(language)}` : ""}`, {
        status: String(val?.event || "PENDING").toUpperCase(),
        rejected_reason: val?.reason && val.reason !== "NONE" ? String(val.reason) : null,
        synced_at: new Date().toISOString(),
    });
}
