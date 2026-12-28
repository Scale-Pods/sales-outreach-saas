import { shownPhone } from "@/lib/leads/shown-phone";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { computeWhatsAppWindow } from "@/lib/whatsapp/inbound";
import { toE164 } from "@/lib/whatsapp/meta";
import { describeFailure } from "@/lib/whatsapp/failures";
import { activeHold } from "@/lib/whatsapp/holds";
import { openDrafts } from "@/lib/whatsapp/ai-drafts";
import { aiMode } from "@/lib/whatsapp/ai-reply";
import { readableBody } from "@/lib/whatsapp/chat";
import { templateTexts } from "@/lib/whatsapp/template-texts";
import { chatMetas, notesFor } from "@/lib/whatsapp/inbox";
import { optInsFor } from "@/lib/whatsapp/opt-in";
import { replyTags } from "@/lib/whatsapp/reply-tags-data";
import { chatCampaigns, listChats } from "@/lib/whatsapp/chat-list-data";
import { readFilters } from "@/lib/whatsapp/chat-list";

/**
 * WhatsApp conversations, one per contact.
 *   GET ?q=&view=…     → conversations searched, filtered and sorted over every chat (see readFilters), a screenful
 *                        at a time (?limit=), with counts for the tabs and tags; ?attention=1: only those waiting
 *   GET ?contact=+91…  → one conversation's messages, oldest first, plus the lead, window and opt-out state,
 *                        whether the AI or a person is handling it, AI replies waiting for approval and counts,
 *                        who it's assigned to, the team's notes, their agreement to messages, files, reply tag
 *                        and campaigns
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

const FILE_TYPES = new Set(["image", "video", "audio", "document", "sticker"]);
/** What a message's file is called when it came without words of its own. */
const NO_CAPTION = /^Sent (image|video|audio|document|sticker)(: .*| attachment)?$/;

/** A message's file, and the words that came with it. */
function fileOf(r: Row) {
    const type = String(r.message_type || "");
    if (!FILE_TYPES.has(type) || !(r.meta?.media_id || r.meta?.media_path)) return {};
    const name = typeof r.meta?.media_filename === "string" ? r.meta.media_filename : null;
    const caption = r.direction === "outbound" ? (typeof r.meta?.caption === "string" ? r.meta.caption : "") : NO_CAPTION.test(r.body || "") ? "" : (r.body ?? "");
    return { body: caption, file: { kind: type === "sticker" ? "image" : type, url: `/api/whatsapp/media/${r.id}`, name } };
}

export const GET = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const sp = new URL(req.url).searchParams;
    const base = `channel_messages?workspace_id=${eq(s.workspaceId)}&channel=eq.whatsapp`;

    const contactParam = sp.get("contact");
    if (contactParam) {
        const contact = toE164(contactParam);
        if (!contact) throw new HttpError(400, "That isn't a valid WhatsApp number.");
        const [rows, blocked, lead, hold, drafts, mode, counts, metas, notes, optIns, clicks] = await Promise.all([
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
            chatMetas(s.workspaceId, [contact]),
            notesFor(s.workspaceId, contact),
            optInsFor(s.workspaceId, [contact]).catch(() => null),
            db.get<{ last_clicked_at: string }[]>(`whatsapp_links?workspace_id=${eq(s.workspaceId)}&contact=${eq(contact)}&clicks=gt.0&select=last_clicked_at&order=last_clicked_at.desc&limit=1`).catch(() => [] as { last_clicked_at: string }[]),
        ]);
        const lastIn = rows.find((r) => r.direction === "inbound")?.sent_at ?? null;
        const [texts, tags, campaigns] = await Promise.all([
            templateTexts(s.workspaceId, rows.map((r) => r.body)),
            replyTags(s.workspaceId, [contact]),
            chatCampaigns(s.workspaceId, lead[0]?.id ?? null, rows.map((r) => r.campaign_id)),
        ]);
        return {
            contact,
            lead: lead[0]
                ? { id: lead[0].id, first_name: lead[0].first_name, last_name: lead[0].last_name, company: lead[0].company, job_title: lead[0].job_title, email: lead[0].email, phone: shownPhone(lead[0].phone), whatsapp_status: lead[0].whatsapp_status ?? null }
                : null,
            hold,
            // "auto": the AI answers by itself; "approval": it drafts; "off": not set up. A hold means a person has it.
            ai: { mode, paused: Boolean(hold) },
            drafts,
            stats: { inbound: counts[0], outbound: counts[1], total: counts[0] + counts[1] },
            reply_tag: { ...tags.of(contact), ready: tags.ready },
            assigned_to: metas.get(contact)?.assigned_to ?? null,
            assigned_email: metas.get(contact)?.assigned_email ?? null,
            labels: metas.get(contact)?.labels ?? [],
            notes,
            /** null: not kept yet (the database script hasn't run); false: no record */
            opt_in: optIns === null ? null : (optIns.get(contact) ?? false),
            clicked_at: clicks[0]?.last_clicked_at ?? null,
            campaigns,
            opted_out: blocked.length > 0,
            window: computeWhatsAppWindow(lastIn),
            messages: rows.reverse().map(({ meta, ...r }) => ({
                ...r,
                body: readableBody(r.body, texts),
                ...fileOf({ ...r, meta }),
                ai: meta?.ai === true,
                // who sent it: a person (their e-mail), the AI (approved by someone, or on its own), or a campaign
                by: typeof meta?.sent_by === "string" ? meta.sent_by : typeof meta?.approved_by === "string" ? meta.approved_by : null,
                failure: r.status === "failed" ? (({ reason, guidance, category }) => ({ reason, guidance, category }))(describeFailure((meta?.error_code as number) ?? null, r.error)) : null,
            })),
        };
    }

    const limit = Math.min(Math.max(Number(sp.get("limit")) || 100, 1), 2000);
    return listChats({ workspaceId: s.workspaceId, me: s.userId, filters: readFilters(sp), limit, attention: sp.get("attention") === "1" });
});
