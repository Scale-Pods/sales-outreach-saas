import { NextResponse } from "next/server";
import { db, eq } from "@/lib/supabase/admin";
import { metaConfig, verifyMetaSignature } from "@/lib/whatsapp/meta";
import { connectionByPhoneNumberId } from "@/lib/whatsapp/connections";
import { parseInboundWhatsAppMessage } from "@/lib/whatsapp/inbound";
import { sendWhatsApp } from "@/lib/whatsapp/send";
import { maybeAutoReply } from "@/lib/whatsapp/ai-reply";
import { defer } from "@/lib/whatsapp/defer";

/**
 * Meta WhatsApp webhook for numbers connected in the sales app.
 * Each of those numbers has its own webhook address pointing here (set when it connects); the shared
 * Meta app's main address belongs to the HR app. Events for numbers that aren't ours are ignored.
 *   GET  → Meta's verify handshake (WHATSAPP_VERIFY_TOKEN)
 *   POST → delivery statuses and incoming messages; checks X-Hub-Signature-256; always answers 200
 * Messages and statuses are saved before answering, so a Meta retry never loses one. AI replies and
 * template status updates run after the answer (next/server after()), so Meta isn't kept waiting.
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
    const sp = new URL(req.url).searchParams;
    const { verifyToken } = metaConfig();
    if (verifyToken && sp.get("hub.mode") === "subscribe" && sp.get("hub.verify_token") === verifyToken) {
        return new NextResponse(sp.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return NextResponse.json({ error: "Verification failed" }, { status: 403 });
}

const STATUS_MAP: Record<string, string> = { sent: "sent", delivered: "delivered", read: "read", failed: "failed" };
const STATUS_RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3, replied: 4, failed: 5, unsubscribed: 5 };
const ACTIVE_ENROLMENT = "status=in.(pending,queued,sent)";

export async function POST(req: Request) {
    const raw = await req.text();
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
    for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
        for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
            try {
                if (change?.field === "messages") await handleMessagesChange(change.value ?? {});
                else if (change?.field === "message_template_status_update") {
                    const wabaId = String(entry?.id || "");
                    const value = change.value ?? {};
                    defer(() => handleTemplateStatus(wabaId, value).catch((e) => console.error("[webhooks/whatsapp] template status failed:", e?.message)));
                }
            } catch (e: any) {
                console.error("[webhooks/whatsapp] change failed:", e?.message || e);
            }
        }
    }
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
        const rows = await db.get<{ id: string; status: string; meta: any }[]>(
            `channel_messages?workspace_id=${eq(conn.workspace_id)}&channel=eq.whatsapp&provider_message_id=${eq(wamid)}&select=id,status,meta&limit=1`,
        );
        const row = rows[0];
        if (!row || (STATUS_RANK[row.status] ?? 0) >= (STATUS_RANK[next] ?? 0)) continue;
        const errors = Array.isArray(st.errors) ? st.errors : [];
        await db.update(`channel_messages?id=${eq(row.id)}`, {
            status: next,
            ...(next === "failed" ? { error: String(errors[0]?.title || errors[0]?.message || "Failed at Meta").slice(0, 500) } : {}),
            meta: { ...(row.meta || {}), ...(st.pricing ? { pricing: st.pricing } : {}), ...(errors.length ? { errors } : {}) },
        });
    }

    const names = new Map<string, string>();
    for (const c of Array.isArray(val.contacts) ? val.contacts : []) {
        if (c?.wa_id) names.set(String(c.wa_id), String(c?.profile?.name || ""));
    }
    for (const m of Array.isArray(val.messages) ? val.messages : []) {
        const parsed = parseInboundWhatsAppMessage(m);
        if (!parsed) continue;
        await handleInbound(conn.workspace_id, conn.id, conn.display_phone_number || phoneNumberId, parsed, names.get(parsed.fromDigits) || null);
    }
}

async function handleInbound(
    workspaceId: string,
    connectionId: string,
    ourNumber: string,
    msg: NonNullable<ReturnType<typeof parseInboundWhatsAppMessage>>,
    profileName: string | null,
) {
    const contact = `+${msg.fromDigits}`;
    // the lead, and the outbound message it quotes (that message's campaign is the one it answers)
    const [leads, quoted] = await Promise.all([
        db.get<{ id: string; first_name: string | null; last_name: string | null }[]>(
            `leads?workspace_id=${eq(workspaceId)}&phone_e164=${eq(contact)}&select=id,first_name,last_name&limit=1`,
        ),
        msg.replyToWamid
            ? db.get<{ id: string; campaign_id: string | null; campaign_lead_id: string | null }[]>(
                  `channel_messages?workspace_id=${eq(workspaceId)}&provider_message_id=${eq(msg.replyToWamid)}&select=id,campaign_id,campaign_lead_id&limit=1`,
              )
            : Promise.resolve([] as { id: string; campaign_id: string | null; campaign_lead_id: string | null }[]),
    ]);
    const lead = leads[0] ?? null;
    const campaignId: string | null = quoted[0]?.campaign_id ?? null;
    const campaignLeadId: string | null = quoted[0]?.campaign_lead_id ?? null;
    if (quoted[0]) await db.update(`channel_messages?id=${eq(quoted[0].id)}`, { status: "replied" });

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
                meta: { ...(msg.quickReplyPayload ? { quick_reply: msg.quickReplyPayload } : {}), ...(msg.mediaId ? { media_id: msg.mediaId, media_mime: msg.mediaMimeType, media_filename: msg.mediaFilename } : {}) },
            },
        )
        .catch((e: any) => {
            // 23505: Meta retried a message we already have (unique provider_message_id per workspace)
            if (e?.code !== "23505") console.error("[webhooks/whatsapp] inbound log failed:", e?.message);
            return [] as { id: string }[];
        });
    if (!inserted.length) return;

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
        if (lead) await db.update(`campaign_leads?workspace_id=${eq(workspaceId)}&lead_id=${eq(lead.id)}&${ACTIVE_ENROLMENT}`, { status: "unsubscribed", updated_at: new Date().toISOString() });
        return;
    }

    // a reply stops the lead's sequences, as an email reply does (campaigns.stop_on_reply)
    if (lead) {
        const now = new Date().toISOString();
        const enrolments = await db.get<{ id: string; campaign_id: string }[]>(
            `campaign_leads?workspace_id=${eq(workspaceId)}&lead_id=${eq(lead.id)}&${ACTIVE_ENROLMENT}&select=id,campaign_id`,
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

    // AI reply, in the app, after Meta has its answer
    if (msg.messageType === "text" && msg.bodyText) {
        const text = msg.bodyText;
        defer(() =>
            maybeAutoReply(workspaceId, contact, text, lead?.id ?? null).catch((e) => console.error("[webhooks/whatsapp] AI reply failed:", e?.message)),
        );
    }
}

async function handleTemplateStatus(wabaId: string, val: any) {
    const name = String(val?.message_template_name || "");
    if (!wabaId || !name.startsWith("sales_")) return;
    const conns = await db.get<{ id: string }[]>(`whatsapp_connections?waba_id=${eq(wabaId)}&select=id`);
    if (!conns.length) return;
    await db.update(`whatsapp_templates?connection_id=in.(${conns.map((c) => encodeURIComponent(c.id)).join(",")})&name=${eq(name)}`, {
        status: String(val?.event || "PENDING").toUpperCase(),
        rejected_reason: val?.reason && val.reason !== "NONE" ? String(val.reason) : null,
        synced_at: new Date().toISOString(),
    });
}
