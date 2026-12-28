/**
 * Server only: reads every chat of a workspace and hands the Conversations page one screenful of them.
 * With 20270123_whatsapp_chat_list.sql the database keeps one row per chat; before it has run, the rows
 * are worked out from the messages here (up to a limit, and the page says when it was reached).
 */
import { db, eq } from "@/lib/supabase/admin";
import { pages } from "@/lib/supabase/pages";
import { openDraftCounts } from "./ai-drafts";
import { readableBody } from "./chat";
import { activeHolds } from "./holds";
import { allReplyTags, notSetUp } from "./reply-tags-data";
import { templateTexts } from "./template-texts";
import { leadName, matchChat, selectChats, snippet, summarize, windowEndsAt, type ChatFilters, type ChatItem, type ChatSummary, type LeadWords, type SummaryMessage } from "./chat-list";

const SUMMARY_COLS = "contact,contact_name,lead_id,connection_id,last_body,last_at,last_direction,last_status,last_inbound_at,unanswered,waiting_since,campaign_ids";
/** Messages read for the list before the database script has run: 30,000. */
const MESSAGE_PAGES = 30;

async function summaries(workspaceId: string): Promise<{ rows: ChatSummary[]; partial: boolean }> {
    try {
        const p = await pages<ChatSummary>(`whatsapp_chat_summaries?workspace_id=${eq(workspaceId)}&select=${SUMMARY_COLS}&order=last_at.desc,contact.asc`);
        return { rows: p.rows, partial: p.more };
    } catch (e) {
        if (!notSetUp(e)) throw e;
    }
    const p = await pages<SummaryMessage>(
        `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&select=direction,status,contact,contact_name,body,sent_at,lead_id,connection_id,campaign_id&order=sent_at.desc,id.desc`,
        MESSAGE_PAGES,
    );
    return { rows: summarize(p.rows), partial: p.more };
}

function chunks<T>(list: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
}
const inList = (values: string[]) => `in.(${values.map((v) => `"${encodeURIComponent(v)}"`).join(",")})`;

type Lead = LeadWords & { phone_e164: string };

async function leadsByPhone(workspaceId: string, contacts: string[]): Promise<Map<string, Lead>> {
    const out = new Map<string, Lead>();
    // a few requests at a time, so a long list doesn't open hundreds at once
    for (const group of chunks(chunks(contacts, 150), 6)) {
        const found = await Promise.all(
            group.map((some) => db.get<Lead[]>(`leads?workspace_id=${eq(workspaceId)}&phone_e164=${inList(some)}&select=phone_e164,first_name,last_name,company,email,job_title`)),
        );
        for (const l of found.flat()) if (!out.has(l.phone_e164)) out.set(l.phone_e164, l);
    }
    return out;
}

/** `%` and `_` typed by a person mean themselves; `*` is PostgREST's own wildcard, so it can't be searched. */
const likeText = (q: string) => encodeURIComponent(q.replace(/\*/g, "").replace(/[\\%_]/g, "\\$&"));

/** Chats with the words in a message, each with the newest such line. Includes what a template says. */
async function messageHits(workspaceId: string, q: string): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const words = q.replace(/\*/g, "").trim();
    if (words.length < 2) return out;
    const base = `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&select=contact,body,sent_at`;
    // a sent template is logged by its name and values, so its wording is looked up first
    const templates = await db
        .get<{ name: string }[]>(`whatsapp_templates?workspace_id=${eq(workspaceId)}&body_text=ilike.*${likeText(words)}*&select=name&limit=20`)
        .catch(() => [] as { name: string }[]);
    const wheres = [`body=ilike.*${likeText(words)}*`, ...[...new Set(templates.map((t) => t.name))].map((n) => `body=like.${encodeURIComponent(`[template ${n}]`)}*`)];
    const found = await Promise.all(wheres.map((w) => pages<{ contact: string | null; body: string | null; sent_at: string }>(`${base}&${w}&order=sent_at.desc,id.desc`, 5)));
    const rows = found.flatMap((p) => p.rows).sort((a, b) => Date.parse(b.sent_at) - Date.parse(a.sent_at));
    const texts = await templateTexts(workspaceId, rows.map((r) => r.body));
    const needle = words.toLowerCase().replace(/\s+/g, " ");
    for (const r of rows) {
        if (!r.contact || out.has(r.contact)) continue;
        const read = readableBody(r.body, texts) ?? "";
        // the template's internal name alone isn't something anyone wrote
        if (read.toLowerCase().replace(/\s+/g, " ").includes(needle)) out.set(r.contact, snippet(read, words));
    }
    return out;
}

type Meta = { contact: string; assigned_to: string | null; assigned_email: string | null; labels: string[] | null };

/** Who has which chat and its labels. Empty before the team inbox's tables exist. */
async function allChatMetas(workspaceId: string): Promise<Map<string, Meta>> {
    const p = await pages<Meta>(`whatsapp_chats?workspace_id=${eq(workspaceId)}&select=contact,assigned_to,assigned_email,labels&order=contact.asc`).catch((e) => {
        if (!notSetUp(e)) throw e;
        return { rows: [] as Meta[] };
    });
    return new Map(p.rows.map((r) => [r.contact, r]));
}

async function campaignNames(workspaceId: string, ids: string[]): Promise<{ id: string; name: string }[]> {
    const found = await Promise.all(
        chunks(ids, 150).map((some) => db.get<{ id: string; name: string }[]>(`campaigns?workspace_id=${eq(workspaceId)}&id=${inList(some)}&select=id,name`).catch(() => [])),
    );
    return found.flat().sort((a, b) => a.name.localeCompare(b.name));
}

export type ListInput = { workspaceId: string; me: string | null; filters: ChatFilters; limit: number; /** only chats that wait for the team */ attention?: boolean };

export async function listChats({ workspaceId, me, filters, limit, attention }: ListInput) {
    const q = filters.q;
    const [{ rows, partial }, metas, drafts, tagOf, numbers] = await Promise.all([
        summaries(workspaceId),
        allChatMetas(workspaceId),
        openDraftCounts(workspaceId),
        allReplyTags(workspaceId),
        db.get<{ id: string; display_phone_number: string | null; phone_number_id: string }[]>(`whatsapp_connections?workspace_id=${eq(workspaceId)}&select=id,display_phone_number,phone_number_id`).catch(() => []),
    ]);

    // names are only needed for every chat when they decide what shows or in which order
    const namesForAll = Boolean(q) || filters.sort === "name";
    const [leads, hits] = await Promise.all([
        namesForAll ? leadsByPhone(workspaceId, rows.map((r) => r.contact)) : Promise.resolve(new Map<string, Lead>()),
        q ? messageHits(workspaceId, q) : Promise.resolve(new Map<string, string>()),
    ]);

    let found: Set<string> | null = null;
    const why = new Map<string, { kind: "lead" | "message"; text: string }>();
    if (q) {
        found = new Set();
        for (const r of rows) {
            const m = matchChat(q, r, leads.get(r.contact));
            const line = hits.get(r.contact);
            if (m.hit) {
                found.add(r.contact);
                if (m.why) why.set(r.contact, { kind: "lead", text: m.why });
            } else if (line) {
                found.add(r.contact);
                why.set(r.contact, { kind: "message", text: line });
            }
        }
    }

    let items: ChatItem[] = rows.map((r) => ({
        ...r,
        name: leadName(leads.get(r.contact)) ?? r.contact_name,
        tag: tagOf(r.contact).tag,
        assigned_to: metas.get(r.contact)?.assigned_to ?? null,
        labels: metas.get(r.contact)?.labels ?? [],
        drafts: drafts.get(r.contact) ?? 0,
    }));
    if (attention) items = items.filter((c) => c.unanswered > 0 || c.drafts > 0);

    const now = Date.now();
    const { chats, counts } = selectChats(items, filters, { me, found, now });
    const page = chats.slice(0, limit);
    const contacts = page.map((c) => c.contact);

    const [pageLeads, holds, texts, campaigns] = await Promise.all([
        namesForAll ? Promise.resolve(leads) : leadsByPhone(workspaceId, contacts),
        activeHolds(workspaceId, contacts),
        templateTexts(workspaceId, page.map((c) => c.last_body)),
        campaignNames(workspaceId, [...new Set(rows.flatMap((r) => r.campaign_ids ?? []))]),
    ]);
    // with several numbers, each chat says which of the workspace's numbers it's on
    const numberLabel = new Map(numbers.map((n) => [n.id, n.display_phone_number || n.phone_number_id]));

    return {
        conversations: page.map((c) => {
            const ends = windowEndsAt(c.last_inbound_at);
            return {
                contact: c.contact,
                name: leadName(pageLeads.get(c.contact)) ?? c.contact_name,
                lead_id: c.lead_id,
                last_body: readableBody(c.last_body, texts),
                last_at: c.last_at,
                last_direction: c.last_direction,
                last_status: c.last_status,
                last_inbound_at: c.last_inbound_at,
                unanswered: c.unanswered,
                window_open: ends > now,
                window_expires_at: ends > now ? new Date(ends).toISOString() : null,
                number: numbers.length > 1 && c.connection_id ? (numberLabel.get(c.connection_id) ?? null) : null,
                paused: holds.has(c.contact),
                drafts: c.drafts,
                assigned_to: c.assigned_to,
                assigned_email: metas.get(c.contact)?.assigned_email ?? null,
                labels: c.labels,
                tag: c.tag,
                tag_by: tagOf(c.contact).by,
                match: why.get(c.contact) ?? null,
            };
        }),
        total: chats.length,
        /** every chat there is, searched and filtered or not */
        all: items.length,
        counts,
        options: { campaigns, numbers: numbers.length > 1 ? numbers.map((n) => ({ id: n.id, label: numberLabel.get(n.id)! })) : [] },
        partial,
    };
}

export type ChatCampaign = { id: string; name: string; status: string; crm_status: string | null };

/** The WhatsApp campaigns behind one chat: the ones that messaged it and the ones its lead is in. */
export async function chatCampaigns(workspaceId: string, leadId: string | null, fromMessages: (string | null)[]): Promise<ChatCampaign[]> {
    const enrolled = leadId
        ? await db.get<{ campaign_id: string; crm_status: string | null }[]>(`campaign_leads?workspace_id=${eq(workspaceId)}&lead_id=${eq(leadId)}&select=campaign_id,crm_status&limit=50`).catch(() => [])
        : [];
    const ids = [...new Set([...fromMessages.filter((x): x is string => Boolean(x)), ...enrolled.map((e) => e.campaign_id)])];
    if (!ids.length) return [];
    const rows = await db
        .get<{ id: string; name: string; status: string }[]>(`campaigns?workspace_id=${eq(workspaceId)}&id=${inList(ids.slice(0, 50))}&channel=eq.whatsapp&select=id,name,status`)
        .catch(() => []);
    return rows.map((c) => ({ ...c, crm_status: enrolled.find((e) => e.campaign_id === c.id)?.crm_status ?? null }));
}
