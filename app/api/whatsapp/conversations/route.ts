import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { computeWhatsAppWindow } from "@/lib/whatsapp/inbound";
import { toE164 } from "@/lib/whatsapp/meta";
import { describeFailure } from "@/lib/whatsapp/failures";
import { activeHold } from "@/lib/whatsapp/holds";

/**
 * WhatsApp conversations, one per contact.
 *   GET ?q=            → the latest conversations (who, last message, whether the 24-hour reply window is open)
 *   GET ?contact=+91…  → one conversation's messages, oldest first, plus the lead, window and opt-out state
 */
export const dynamic = "force-dynamic";

type Row = {
    id: string;
    direction: "inbound" | "outbound";
    status: string;
    contact: string | null;
    contact_name: string | null;
    body: string | null;
    sent_at: string;
    lead_id: string | null;
    campaign_id: string | null;
    message_type: string | null;
    error: string | null;
    meta: Record<string, unknown> | null;
};
const COLS = "id,direction,status,contact,contact_name,body,sent_at,lead_id,campaign_id,message_type,error,meta";

export const GET = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const sp = new URL(req.url).searchParams;
    const base = `channel_messages?workspace_id=${eq(s.workspaceId)}&channel=eq.whatsapp`;

    const contactParam = sp.get("contact");
    if (contactParam) {
        const contact = toE164(contactParam);
        if (!contact) throw new HttpError(400, "That isn't a valid WhatsApp number.");
        const [rows, blocked, lead, hold] = await Promise.all([
            db.get<Row[]>(`${base}&contact=${eq(contact)}&select=${COLS}&order=sent_at.desc&limit=300`),
            db.get<{ id: string }[]>(`global_blocklist?workspace_id=${eq(s.workspaceId)}&type=eq.phone&value=${eq(contact)}&resubscribed_at=is.null&select=id&limit=1`),
            db.get<any[]>(`leads?workspace_id=${eq(s.workspaceId)}&phone_e164=${eq(contact)}&select=*&limit=1`),
            activeHold(s.workspaceId, contact),
        ]);
        const lastIn = rows.find((r) => r.direction === "inbound")?.sent_at ?? null;
        return {
            contact,
            lead: lead[0]
                ? { id: lead[0].id, first_name: lead[0].first_name, last_name: lead[0].last_name, company: lead[0].company, job_title: lead[0].job_title, email: lead[0].email, whatsapp_status: lead[0].whatsapp_status ?? null }
                : null,
            hold,
            opted_out: blocked.length > 0,
            window: computeWhatsAppWindow(lastIn),
            messages: rows.reverse().map(({ meta, ...r }) => ({
                ...r,
                ai: meta?.ai === true,
                failure: r.status === "failed" ? (({ reason, guidance, category }) => ({ reason, guidance, category }))(describeFailure((meta?.error_code as number) ?? null, r.error)) : null,
            })),
        };
    }

    const q = (sp.get("q") || "").replace(/[^\p{L}\p{N}+\- ]/gu, "").trim().slice(0, 60);
    const search = q ? `&or=(contact.ilike.*${encodeURIComponent(q)}*,contact_name.ilike.*${encodeURIComponent(q)}*)` : "";
    const [rows, numbers] = await Promise.all([
        db.get<(Row & { connection_id?: string | null })[]>(`${base}${search}&select=id,direction,status,contact,contact_name,body,sent_at,lead_id,connection_id&order=sent_at.desc&limit=3000`),
        db.get<{ id: string; display_phone_number: string | null; phone_number_id: string }[]>(`whatsapp_connections?workspace_id=${eq(s.workspaceId)}&select=id,display_phone_number,phone_number_id`).catch(() => []),
    ]);
    // with several numbers, each chat says which of the workspace's numbers it's on
    const numberLabel = new Map(numbers.map((n) => [n.id, n.display_phone_number || n.phone_number_id]));
    const byContact = new Map<string, any>();
    for (const r of rows) {
        if (!r.contact) continue;
        let c = byContact.get(r.contact);
        if (!c) {
            c = {
                contact: r.contact,
                name: r.contact_name,
                lead_id: r.lead_id,
                last_body: r.body,
                last_at: r.sent_at,
                last_direction: r.direction,
                last_status: r.status,
                last_inbound_at: null,
                unanswered: 0,
                number: numbers.length > 1 && r.connection_id ? (numberLabel.get(r.connection_id) ?? null) : null,
            };
            byContact.set(r.contact, c);
        }
        if (!c.name && r.contact_name) c.name = r.contact_name;
        if (!c.lead_id && r.lead_id) c.lead_id = r.lead_id;
        if (r.direction === "inbound" && !c.last_inbound_at) c.last_inbound_at = r.sent_at;
    }
    // inbound messages newer than our last outbound one: what's waiting for an answer (one pass, newest first)
    const answered = new Set<string>();
    for (const r of rows) {
        if (!r.contact || answered.has(r.contact)) continue;
        if (r.direction === "outbound") answered.add(r.contact);
        else byContact.get(r.contact).unanswered++;
    }
    for (const c of byContact.values()) c.window_open = computeWhatsAppWindow(c.last_inbound_at).windowOpen;
    return { conversations: [...byContact.values()].slice(0, 200) };
});
