/**
 * Reads the tags chats show (saving a correction is reply-tags-save.ts, so the polled chat list stays light).
 * Tags from replies need no new database fields. A correction is kept on the chat (whatsapp_chats), which
 * needs 20270122_whatsapp_reply_tags.sql; before it runs tags still show and `ready` is false.
 */
import { db, eq, SupabaseError } from "@/lib/supabase/admin";
import { pages } from "@/lib/supabase/pages";
import { REPLY_GROUPS, looksAutomatic, type ReplyGroup, type SortedReply } from "./reply-groups";
import { chatTag, type ChatTag, type ManualTag, type ReplyTag, type SortedIn } from "./reply-tags";

export const TAG_SCRIPT = "20270122_whatsapp_reply_tags.sql";

/** The fields or the table aren't there yet (its script hasn't run). */
export const notSetUp = (e: unknown) => e instanceof SupabaseError && ["42703", "42P01", "PGRST204", "PGRST205"].includes(e.code ?? "");

function chunks<T>(list: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
}
const inList = (values: string[]) => `in.(${values.map((v) => `"${encodeURIComponent(v)}"`).join(",")})`;

type ReplyRow = { contact: string; sent_at: string; body: string | null; reply: SortedReply | null };

const REPLY_COLS = "select=contact,sent_at,body,reply:meta->reply";
const inboundSorted = (workspaceId: string) => `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&direction=eq.inbound&meta->reply=not.is.null`;

function byContact(rows: ReplyRow[]): Map<string, SortedIn[]> {
    const out = new Map<string, SortedIn[]>();
    for (const r of rows) {
        let group = r.reply?.group as ReplyGroup;
        if (!REPLY_GROUPS.includes(group)) continue;
        // a phone's own message is kept as "auto" when it arrives: an away one reads as out of office
        if (group === "auto" && r.reply?.model === "keyword") group = looksAutomatic(r.body || "") ?? "auto";
        const list = out.get(r.contact) ?? [];
        list.push({ group, intent: r.reply?.intent ?? null, at: r.sent_at });
        out.set(r.contact, list);
    }
    return out;
}

async function sortedReplies(workspaceId: string, contacts: string[]): Promise<Map<string, SortedIn[]>> {
    const found = await Promise.all(
        // small groups, so one request's row limit can't cut off a quiet chat's replies
        chunks(contacts, 50).map((some) =>
            db
                .get<ReplyRow[]>(`${inboundSorted(workspaceId)}&contact=${inList(some)}&${REPLY_COLS}&order=sent_at.desc&limit=1000`)
                .catch(() => [] as ReplyRow[]),
        ),
    );
    return byContact(found.flat());
}

/**
 * Every chat's tag at once, for filtering and counting the whole list: reads all sorted replies, all
 * corrections and the blocklist page by page instead of asking chat by chat.
 */
export async function allReplyTags(workspaceId: string): Promise<(contact: string) => ChatTag> {
    const [replies, manual, blocked] = await Promise.all([
        pages<ReplyRow>(`${inboundSorted(workspaceId)}&${REPLY_COLS}&order=sent_at.desc,id.desc`, 30)
            .then((p) => byContact(p.rows))
            .catch(() => new Map<string, SortedIn[]>()),
        pages<{ contact: string; reply_tag: ReplyTag; reply_tag_at: string }>(`whatsapp_chats?workspace_id=${eq(workspaceId)}&reply_tag=not.is.null&select=contact,reply_tag,reply_tag_at&order=contact.asc`)
            .then((p) => new Map(p.rows.map((r) => [r.contact, { tag: r.reply_tag, at: r.reply_tag_at }])))
            .catch((e) => {
                if (!notSetUp(e)) throw e;
                return new Map<string, ManualTag>();
            }),
        pages<{ value: string }>(`global_blocklist?workspace_id=${eq(workspaceId)}&type=eq.phone&resubscribed_at=is.null&select=value&order=value.asc`)
            .then((p) => new Set(p.rows.map((r) => r.value)))
            .catch(() => new Set<string>()),
    ]);
    return (contact) => chatTag({ replies: replies.get(contact) ?? [], manual: manual.get(contact), optedOut: blocked.has(contact) });
}

async function manualTags(workspaceId: string, contacts: string[]): Promise<{ ready: boolean; tags: Map<string, ManualTag> }> {
    const tags = new Map<string, ManualTag>();
    try {
        const pages = await Promise.all(
            chunks(contacts, 200).map((some) =>
                db.get<{ contact: string; reply_tag: ReplyTag; reply_tag_at: string }[]>(
                    `whatsapp_chats?workspace_id=${eq(workspaceId)}&contact=${inList(some)}&reply_tag=not.is.null&select=contact,reply_tag,reply_tag_at`,
                ),
            ),
        );
        for (const r of pages.flat()) tags.set(r.contact, { tag: r.reply_tag, at: r.reply_tag_at });
        return { ready: true, tags };
    } catch (e) {
        if (!notSetUp(e)) throw e;
        return { ready: false, tags };
    }
}

async function blockedPhones(workspaceId: string, contacts: string[]): Promise<Set<string>> {
    const pages = await Promise.all(
        chunks(contacts, 200).map((some) =>
            db.get<{ value: string }[]>(`global_blocklist?workspace_id=${eq(workspaceId)}&type=eq.phone&value=${inList(some)}&resubscribed_at=is.null&select=value`),
        ),
    );
    return new Set(pages.flat().map((r) => r.value));
}

/** `strict`: fail rather than guess when the blocklist can't be read (saving a tag must know). */
export async function tagData(workspaceId: string, contacts: string[], strict = false) {
    const blocklist = blockedPhones(workspaceId, contacts);
    const [replies, manual, blocked] = await Promise.all([sortedReplies(workspaceId, contacts), manualTags(workspaceId, contacts), strict ? blocklist : blocklist.catch(() => new Set<string>())]);
    const of = (contact: string): ChatTag => chatTag({ replies: replies.get(contact) ?? [], manual: manual.tags.get(contact), optedOut: blocked.has(contact) });
    return { of, ready: manual.ready, replies, blocked };
}

export async function replyTags(workspaceId: string, contacts: string[]): Promise<{ of: (contact: string) => ChatTag; ready: boolean }> {
    const list = [...new Set(contacts.filter(Boolean))];
    if (!list.length) return { of: () => ({ tag: null, by: null }), ready: true };
    const { of, ready } = await tagData(workspaceId, list);
    return { of, ready };
}
