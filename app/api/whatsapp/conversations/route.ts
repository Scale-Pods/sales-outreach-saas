import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { computeWhatsAppWindow } from "@/lib/whatsapp/inbound";
import { toE164 } from "@/lib/whatsapp/meta";
import { describeFailure } from "@/lib/whatsapp/failures";
import { activeHold, activeHolds } from "@/lib/whatsapp/holds";
import { openDraftCounts, openDrafts } from "@/lib/whatsapp/ai-drafts";
import { aiMode } from "@/lib/whatsapp/ai-reply";
import { readableBody, templateName } from "@/lib/whatsapp/chat";

/**
 * WhatsApp conversations, one per contact.
 *   GET ?q=            → the latest conversations (who, last message, whether the 24-hour reply window is open)
 *   GET ?contact=+91…  → one conversation's messages, oldest first, plus the lead, window and opt-out state,
 *                        whether the AI or a person is handling it, AI replies waiting for approval and counts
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

/** The wording of the templates these messages used, so a chat shows what the customer actually read. */
async function templateTexts(workspaceId: string, bodies: (string | null)[]): Promise<Map<string, string>> {
    const names = [...new Set(bodies.map(templateName).filter((n): n is string => Boolean(n)))];
    if (!names.length) return new Map();
    const rows = await db
        .get<{ name: string; body_text: string | null }[]>(`whatsapp_templates?workspace_id=${eq(workspaceId)}&name=in.(${names.map((n) => `"${encodeURIComponent(n)}"`).join(",")})&select=name,body_text`)
        .catch(() => []);
    return new Map(rows.filter((r) => r.body_text).map((r) => [r.name, r.body_text!]));
}

export const GET = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const sp = new URL(req.url).searchParams;
    const base = `channel_messages?workspace_id=${eq(s.workspaceId)}&channel=eq.whatsapp`;

    const contactParam = sp.get("contact");
    if (contactParam) {
        const contact = toE164(contactParam);
        if (!contact) throw new HttpError(400, "That isn't a valid WhatsApp number.");
        const [rows, blocked, lead, hold, drafts, mode, counts] = await Promise.all([
            db.get<Row[]>(`${base}&contact=${eq(contact)}&select=${COLS}&order=sent_at.desc&limit=300`),
            db.get<{ id: string }[]>(`global_blocklist?workspace_id=${eq(s.workspaceId)}&type=eq.phone&value=${eq(contact)}&resubscribed_at=is.null&select=id&limit=1`),
            db.get<any[]>(`leads?workspace_id=${eq(s.workspaceId)}&phone_e164=${eq(contact)}&select=*&limit=1`),
            activeHold(s.workspaceId, contact),
            openDrafts(s.workspaceId, contact),
            aiMode(s.workspaceId),
            Promise.all([
                db.count(`${base}&contact=${eq(contact)}&direction=eq.inbound`).catch(() => 0),
                db.count(`${base}&contact=${eq(contact)}&direction=eq.outbound`).catch(() => 0),
            ]),
        ]);
        const lastIn = rows.find((r) => r.direction === "inbound")?.sent_at ?? null;
        const texts = await templateTexts(s.workspaceId, rows.map((r) => r.body));
        return {
            contact,
            lead: lead[0]
                ? { id: lead[0].id, first_name: lead[0].first_name, last_name: lead[0].last_name, company: lead[0].company, job_title: lead[0].job_title, email: lead[0].email, whatsapp_status: lead[0].whatsapp_status ?? null }
                : null,
            hold,
            // "auto": the AI answers by itself; "approval": it drafts; "off": not set up. A hold means a person has it.
            ai: { mode, paused: Boolean(hold) },
            drafts,
            stats: { inbound: counts[0], outbound: counts[1], total: counts[0] + counts[1] },
            opted_out: blocked.length > 0,
            window: computeWhatsAppWindow(lastIn),
            messages: rows.reverse().map(({ meta, ...r }) => ({
                ...r,
                body: readableBody(r.body, texts),
                ai: meta?.ai === true,
                // who sent it: a person (their e-mail), the AI (approved by someone, or on its own), or a campaign
                by: typeof meta?.sent_by === "string" ? meta.sent_by : typeof meta?.approved_by === "string" ? meta.approved_by : null,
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
    const list = [...byContact.values()].slice(0, 200);
    const [holds, drafts] = await Promise.all([activeHolds(s.workspaceId, list.map((c) => c.contact)), openDraftCounts(s.workspaceId)]);
    const texts = await templateTexts(s.workspaceId, list.map((c) => c.last_body));
    for (const c of list) {
        c.last_body = readableBody(c.last_body, texts);
        c.window_open = computeWhatsAppWindow(c.last_inbound_at).windowOpen;
        c.paused = holds.has(c.contact);
        c.drafts = drafts.get(c.contact) ?? 0;
    }
    return { conversations: list };
});
