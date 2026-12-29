/**
 * The messages the WhatsApp analytics are counted from, for the Analytics page and the sidebar
 * assistant: campaign messages sent, and the replies that answer them.
 */
import { db, eq } from "@/lib/supabase/admin";
import { rangeFilter, type ServerRange } from "@/lib/date-range";
import type { InRow, OutRow } from "./analytics";

const PAGE = 1000;
const MAX_ROWS = 30_000;

/** Every row of a query, newest first, five pages at a time. */
export async function readRows<T>(q: string, max = MAX_ROWS): Promise<{ rows: T[]; truncated: boolean }> {
    const out: T[] = [];
    for (let at = 0; at < max; at += PAGE * 5) {
        const pages = await Promise.all([0, 1, 2, 3, 4].map((i) => (at + i * PAGE < max ? db.get<T[]>(`${q}&limit=${PAGE}&offset=${at + i * PAGE}`) : Promise.resolve([] as T[]))));
        for (const p of pages) out.push(...p);
        if (pages[4].length < PAGE) return { rows: out, truncated: false };
    }
    return { rows: out, truncated: true };
}

type Reply = InRow & { id: string };

export async function loadWhatsAppMessages(ws: string, campaign: string | null, range: ServerRange) {
    const base = `channel_messages?workspace_id=${eq(ws)}&channel=eq.whatsapp`;
    const mine = campaign ? `&campaign_id=${eq(campaign)}` : "";
    const when = rangeFilter("sent_at", range);
    const [out, inbound] = await Promise.all([
        readRows<OutRow>(`${base}&direction=eq.outbound${mine || "&campaign_id=not.is.null"}${when}&select=status,contact,campaign_id,sent_at,error,meta&order=sent_at.desc,id.desc`),
        readRows<Reply>(`${base}&direction=eq.inbound${when}&select=id,contact,campaign_id,sent_at,body,meta&order=sent_at.desc,id.desc`, 10_000),
    ]);
    const replies = inbound.rows;
    // a reply saved before replies were tied to campaigns answers the last campaign message sent to that person
    const loose = [...new Set(replies.filter((r) => !r.campaign_id && r.contact).map((r) => r.contact!))].slice(0, 2_000);
    const sends = new Map<string, { campaign_id: string; sent_at: string }[]>();
    for (let i = 0; i < loose.length; i += 100) {
        const found = await db.get<{ contact: string; campaign_id: string; sent_at: string }[]>(`${base}&direction=eq.outbound&campaign_id=not.is.null&status=neq.failed&contact=in.(${loose.slice(i, i + 100).map(encodeURIComponent).join(",")})&select=contact,campaign_id,sent_at&order=sent_at.desc&limit=${PAGE}`);
        for (const f of found) sends.set(f.contact, [...(sends.get(f.contact) ?? []), f]);
    }
    for (const r of replies) {
        if (r.campaign_id || !r.contact) continue;
        const at = Date.parse(r.sent_at);
        r.campaign_id = sends.get(r.contact)?.find((x) => Date.parse(x.sent_at) <= at && at - Date.parse(x.sent_at) < 14 * 86_400_000)?.campaign_id ?? null;
    }
    return { out: out.rows, replies: replies.filter((r) => (campaign ? r.campaign_id === campaign : r.campaign_id)), truncated: out.truncated || inbound.truncated };
}
