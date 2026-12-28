/**
 * The Conversations list: one row per chat, and searching, filtering, sorting and counting over all of
 * them. No server or browser code, so the route, the page and the tests share it.
 */
import { REPLY_TAGS, type ReplyTag } from "./reply-tags";

/** What the list keeps about a chat. 20270123_whatsapp_chat_list.sql keeps the same in the database. */
export type ChatSummary = {
    contact: string;
    contact_name: string | null;
    lead_id: string | null;
    connection_id: string | null;
    last_body: string | null;
    last_at: string;
    last_direction: "inbound" | "outbound";
    last_status: string;
    last_inbound_at: string | null;
    /** their messages since our last one */
    unanswered: number;
    /** when the oldest of those came in */
    waiting_since: string | null;
    campaign_ids: string[];
};

export type SummaryMessage = {
    contact: string | null;
    contact_name: string | null;
    lead_id: string | null;
    connection_id?: string | null;
    campaign_id?: string | null;
    direction: "inbound" | "outbound";
    status: string;
    body: string | null;
    sent_at: string;
};

/** The same summary from the messages themselves (newest first), for before the database script has run. */
export function summarize(newestFirst: SummaryMessage[]): ChatSummary[] {
    const chats = new Map<string, ChatSummary & { answered: boolean }>();
    for (const m of newestFirst) {
        if (!m.contact) continue;
        let c = chats.get(m.contact);
        if (!c) {
            c = {
                contact: m.contact,
                contact_name: null,
                lead_id: null,
                connection_id: null,
                last_body: m.body,
                last_at: m.sent_at,
                last_direction: m.direction,
                last_status: m.status,
                last_inbound_at: null,
                unanswered: 0,
                waiting_since: null,
                campaign_ids: [],
                answered: false,
            };
            chats.set(m.contact, c);
        }
        if (!c.contact_name && m.contact_name) c.contact_name = m.contact_name;
        if (!c.lead_id && m.lead_id) c.lead_id = m.lead_id;
        if (!c.connection_id && m.connection_id) c.connection_id = m.connection_id;
        if (m.campaign_id && !c.campaign_ids.includes(m.campaign_id)) c.campaign_ids.push(m.campaign_id);
        if (m.direction === "inbound") {
            c.last_inbound_at ??= m.sent_at;
            if (!c.answered) {
                c.unanswered++;
                c.waiting_since = m.sent_at;
            }
        } else c.answered = true;
    }
    return [...chats.values()].map(({ answered: _answered, ...c }) => c);
}

/* ───────────── filters ───────────── */

export const VIEWS = ["all", "waiting", "interested"] as const;
export const SORTS = ["newest", "oldest", "waiting", "name", "closing"] as const;
export type View = (typeof VIEWS)[number];
export type Sort = (typeof SORTS)[number];

export const SORT_LABEL: Record<Sort, string> = {
    newest: "Newest first",
    oldest: "Oldest first",
    waiting: "Waiting longest",
    name: "Name A to Z",
    closing: "Window closing soonest",
};

export type ChatFilters = {
    q: string;
    view: View;
    /** "all", "none" (no tag) or one reply tag */
    tag: "all" | "none" | ReplyTag;
    /** "" means any, for all of the following */
    campaign: string;
    number: string;
    window: "" | "open" | "closed";
    drafts: "" | "yes";
    /** "mine", "none" or a teammate's id */
    assigned: string;
    label: string;
    sort: Sort;
};

export const NO_FILTERS: ChatFilters = { q: "", view: "all", tag: "all", campaign: "", number: "", window: "", drafts: "", assigned: "", label: "", sort: "newest" };

const oneOf = <T extends string>(v: string | null, list: readonly T[], otherwise: T): T => (v && (list as readonly string[]).includes(v) ? (v as T) : otherwise);

/** Filters from an address: the page's own, so a refresh keeps them, and the list request's. */
export function readFilters(sp: URLSearchParams): ChatFilters {
    const text = (k: string) => (sp.get(k) || "").trim().slice(0, 80);
    return {
        q: text("q"),
        view: oneOf(sp.get("view"), VIEWS, "all"),
        tag: oneOf(sp.get("tag"), ["all", "none", ...REPLY_TAGS] as const, "all"),
        campaign: text("campaign"),
        number: text("number"),
        window: oneOf(sp.get("window"), ["", "open", "closed"] as const, ""),
        drafts: oneOf(sp.get("drafts"), ["", "yes"] as const, ""),
        assigned: text("assigned"),
        label: text("label"),
        sort: oneOf(sp.get("sort"), SORTS, "newest"),
    };
}

/** Only what differs from the start, so an untouched list has a plain address. */
export function writeFilters(f: ChatFilters, into = new URLSearchParams()): URLSearchParams {
    for (const k of Object.keys(NO_FILTERS) as (keyof ChatFilters)[]) {
        if (f[k] === NO_FILTERS[k]) into.delete(k);
        else into.set(k, f[k]);
    }
    return into;
}

/** How many of the choices behind the "Filters" button are set. */
export const filterCount = (f: ChatFilters) => [f.tag !== "all", f.campaign, f.number, f.window, f.drafts, f.assigned, f.label].filter(Boolean).length;
export const isFiltered = (f: ChatFilters) => Boolean(f.q) || f.view !== "all" || filterCount(f) > 0;

/** A chat with everything a filter or a sort can ask about. */
export type ChatItem = ChatSummary & {
    name: string | null;
    tag: ReplyTag | null;
    assigned_to: string | null;
    labels: string[];
    drafts: number;
};

export const WINDOW_MS = 24 * 60 * 60 * 1000;
export const windowEndsAt = (lastInboundAt: string | null): number => (lastInboundAt ? Date.parse(lastInboundAt) + WINDOW_MS : 0);

/** Everything but the search, the view and the tag, which the counts need apart. */
function passes(c: ChatItem, f: ChatFilters, me: string | null, now: number) {
    if (f.campaign && !c.campaign_ids.includes(f.campaign)) return false;
    if (f.number && c.connection_id !== f.number) return false;
    if (f.window && windowEndsAt(c.last_inbound_at) > now !== (f.window === "open")) return false;
    if (f.drafts && !c.drafts) return false;
    if (f.assigned === "mine" ? !me || c.assigned_to !== me : f.assigned === "none" ? Boolean(c.assigned_to) : f.assigned ? c.assigned_to !== f.assigned : false) return false;
    if (f.label && !c.labels.includes(f.label)) return false;
    return true;
}
const inView = (c: ChatItem, view: View) => (view === "waiting" ? c.unanswered > 0 : view === "interested" ? c.tag === "interested" : true);
const hasTag = (c: ChatItem, tag: ChatFilters["tag"]) => (tag === "all" ? true : tag === "none" ? !c.tag : c.tag === tag);

const time = (iso: string | null) => (iso ? Date.parse(iso) : 0);
const newest = (a: ChatItem, b: ChatItem) => time(b.last_at) - time(a.last_at) || a.contact.localeCompare(b.contact);
/** Names first, A to Z; chats known only by number come after them. */
const byName = (a: ChatItem, b: ChatItem) => Number(!a.name) - Number(!b.name) || (a.name ?? a.contact).localeCompare(b.name ?? b.contact, undefined, { sensitivity: "base" }) || newest(a, b);

function order(sort: Sort, now: number): (a: ChatItem, b: ChatItem) => number {
    if (sort === "oldest") return (a, b) => -newest(a, b);
    if (sort === "name") return byName;
    // the chats that have nothing to wait for, or a closed window, follow in the usual order
    if (sort === "waiting") return (a, b) => Number(!a.unanswered) - Number(!b.unanswered) || (a.unanswered ? time(a.waiting_since) - time(b.waiting_since) : 0) || newest(a, b);
    if (sort === "closing") {
        const open = (c: ChatItem) => windowEndsAt(c.last_inbound_at) > now;
        return (a, b) => Number(!open(a)) - Number(!open(b)) || (open(a) ? time(a.last_inbound_at) - time(b.last_inbound_at) : 0) || newest(a, b);
    }
    return newest;
}

export type ChatCounts = { views: Record<View, number>; tags: Partial<Record<ReplyTag | "none", number>> };

/**
 * The chats to show, in order, with how many each view and tag would show. `found`: the chats the search
 * matched (null when nothing is searched).
 */
export function selectChats(all: ChatItem[], f: ChatFilters, ctx: { me: string | null; found: Set<string> | null; now?: number }): { chats: ChatItem[]; counts: ChatCounts } {
    const now = ctx.now ?? Date.now();
    const base = all.filter((c) => (!ctx.found || ctx.found.has(c.contact)) && passes(c, f, ctx.me, now));

    const views: ChatCounts["views"] = { all: 0, waiting: 0, interested: 0 };
    for (const c of base) {
        if (!hasTag(c, f.tag)) continue;
        for (const v of VIEWS) if (inView(c, v)) views[v]++;
    }
    const tags: ChatCounts["tags"] = {};
    for (const c of base) {
        if (!inView(c, f.view)) continue;
        const k = c.tag ?? "none";
        tags[k] = (tags[k] ?? 0) + 1;
    }
    return { chats: base.filter((c) => inView(c, f.view) && hasTag(c, f.tag)).sort(order(f.sort, now)), counts: { views, tags } };
}

/* ───────────── search ───────────── */

export type LeadWords = { first_name: string | null; last_name: string | null; company: string | null; email: string | null; job_title?: string | null };

export const leadName = (l: LeadWords | null | undefined) => (l ? [l.first_name, l.last_name].filter(Boolean).join(" ").trim() || null : null);

/** "+91 98861-06703" and "9886106703" both find +919886106703. Null: the search isn't a number. */
export function searchedDigits(q: string): string | null {
    if (!/^[\d\s()+.\-]+$/.test(q)) return null;
    const digits = q.replace(/\D/g, "");
    return digits.length >= 3 ? digits : null;
}

/** Whether the number or a name finds the chat, or else the lead's company or e-mail (returned, to show why). */
export function matchChat(q: string, chat: { contact: string; contact_name: string | null }, lead: LeadWords | null | undefined): { hit: boolean; why?: string } {
    const needle = q.toLowerCase().replace(/\s+/g, " ");
    if (!needle) return { hit: true };
    const has = (v: string | null | undefined) => Boolean(v && v.toLowerCase().replace(/\s+/g, " ").includes(needle));
    const digits = searchedDigits(q);
    if (digits && chat.contact.replace(/\D/g, "").includes(digits)) return { hit: true };
    if (has(chat.contact) || has(chat.contact_name) || has(leadName(lead))) return { hit: true };
    for (const v of [lead?.company, lead?.email]) if (has(v)) return { hit: true, why: v! };
    return { hit: false };
}

/** The part of a message around the searched words. */
export function snippet(body: string, q: string, size = 80): string {
    const text = body.replace(/\s+/g, " ").trim();
    const at = text.toLowerCase().indexOf(q.toLowerCase().replace(/\s+/g, " "));
    if (at < 0 || text.length <= size) return text.length > size ? `${text.slice(0, size - 1)}…` : text;
    const from = Math.max(0, Math.min(at - 24, text.length - size));
    return `${from ? "…" : ""}${text.slice(from, from + size)}${from + size < text.length ? "…" : ""}`;
}
