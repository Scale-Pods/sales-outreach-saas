import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { toE164 } from "@/lib/whatsapp/meta";
import { cleanLabels, inboxReady, saveChatMeta, savedReplies, teamMembers } from "@/lib/whatsapp/inbox";
import { PICKABLE_TAGS } from "@/lib/whatsapp/reply-tags";
import { setReplyTag } from "@/lib/whatsapp/reply-tags-save";
import { readInput } from '@/lib/validation/input';
import { plainIssue } from '@/lib/validation/limits';

/**
 * The team inbox.
 *   GET  → whether it's set up, the teammates, the saved replies and the labels in use
 *   POST → one change: give a chat to someone, set its labels or reply tag, add or remove a note or a saved reply
 */
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    if (!(await inboxReady())) return { ready: false, me: s.userId, members: [], saved: [], labels: [] };
    const [members, saved, chats] = await Promise.all([
        teamMembers(s.workspaceId).catch(() => []),
        savedReplies(s.workspaceId),
        db.get<{ labels: string[] | null }[]>(`whatsapp_chats?workspace_id=${eq(s.workspaceId)}&select=labels&limit=1000`),
    ]);
    return { ready: true, me: s.userId, members, saved, labels: [...new Set(chats.flatMap((c) => c.labels ?? []))].sort() };
});

const contact = z.string().min(6).max(32);
const Body = z.discriminatedUnion("action", [
    z.object({ action: z.literal("assign"), contact, user_id: z.string().uuid().nullable() }),
    z.object({ action: z.literal("labels"), contact, labels: z.array(z.string().max(30)).max(8) }),
    z.object({ action: z.literal("note"), contact, body: z.string().trim().min(1).max(2000) }),
    /** tag null: back to what their replies say */
    z.object({ action: z.literal("tag"), contact, tag: z.enum(PICKABLE_TAGS).nullable() }),
    z.object({ action: z.literal("delete_note"), id: z.string().uuid() }),
    z.object({ action: z.literal("save_reply"), title: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(4096) }),
    z.object({ action: z.literal("delete_reply"), id: z.string().uuid() }),
]);

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const parsed = Body.safeParse(await readInput(req, null, { names: { title: 'Title' }, limits: { title: 60, labels: 30, body: 4096 } }));
    if (!parsed.success) throw new HttpError(400, plainIssue(parsed.error, "Check what you typed."));
    if (!(await inboxReady())) throw new HttpError(503, "To use the team inbox, run 20270110_whatsapp_optin_inbox_clicks.sql in Supabase first.");
    const d = parsed.data;
    if (d.action === "delete_note") await db.remove(`whatsapp_notes?workspace_id=${eq(s.workspaceId)}&id=${eq(d.id)}`);
    else if (d.action === "delete_reply") await db.remove(`whatsapp_saved_replies?workspace_id=${eq(s.workspaceId)}&id=${eq(d.id)}`);
    else if (d.action === "save_reply") await db.insert("whatsapp_saved_replies", { workspace_id: s.workspaceId, title: d.title, body: d.body });
    else {
        const to = toE164(d.contact);
        if (!to) throw new HttpError(400, "That isn't a valid WhatsApp number.");
        if (d.action === "tag") return { ok: true, ...(await setReplyTag({ workspaceId: s.workspaceId, contact: to, tag: d.tag, byEmail: s.email ?? null })) };
        else if (d.action === "note") await db.insert("whatsapp_notes", { workspace_id: s.workspaceId, contact: to, body: d.body, author_email: s.email });
        else if (d.action === "labels") await saveChatMeta(s.workspaceId, to, { labels: cleanLabels(d.labels) });
        else {
            let email: string | null = null;
            if (d.user_id) {
                // only someone in this workspace can be given a chat
                const member = (await teamMembers(s.workspaceId)).find((m) => m.id === d.user_id);
                if (!member) throw new HttpError(400, "That person isn't in this workspace.");
                email = member.email || member.name;
            }
            await saveChatMeta(s.workspaceId, to, { assigned_to: d.user_id, assigned_email: email });
        }
    }
    return { ok: true };
});
