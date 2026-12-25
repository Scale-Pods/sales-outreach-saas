import { handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { readRange, rangeFilter, type ServerRange } from "@/lib/date-range";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { ownCampaign } from "@/lib/whatsapp/campaign-admin";
import { computeAnalytics, zero, type InRow, type OutRow, type StoppedRow } from "@/lib/whatsapp/analytics";
import { readPhone } from "@/lib/leads/phone";

/**
 * GET ?campaign_id=<uuid>&from=…&to=…&tz=Asia/Kolkata → what campaign messages did: sent, delivered, read,
 * failed and why, replies and what they said, by day, campaign, step and country, with the period before
 * for comparison. Reads at most 30,000 messages a side; past that `truncated` is true and the newest count.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PAGE = 1000;
const MAX_ROWS = 30_000;

/** Every row of a query, newest first, five pages at a time. */
async function rows<T>(q: string, max = MAX_ROWS): Promise<{ rows: T[]; truncated: boolean }> {
    const out: T[] = [];
    for (let at = 0; at < max; at += PAGE * 5) {
        const pages = await Promise.all([0, 1, 2, 3, 4].map((i) => (at + i * PAGE < max ? db.get<T[]>(`${q}&limit=${PAGE}&offset=${at + i * PAGE}`) : Promise.resolve([] as T[]))));
        for (const p of pages) out.push(...p);
        if (pages[4].length < PAGE) return { rows: out, truncated: false };
    }
    return { rows: out, truncated: true };
}

type Reply = InRow & { id: string };

async function load(ws: string, campaign: string | null, range: ServerRange) {
    const base = `channel_messages?workspace_id=${eq(ws)}&channel=eq.whatsapp`;
    const mine = campaign ? `&campaign_id=${eq(campaign)}` : "";
    const when = rangeFilter("sent_at", range);
    const [out, inbound] = await Promise.all([
        rows<OutRow>(`${base}&direction=eq.outbound${mine || "&campaign_id=not.is.null"}${when}&select=status,contact,campaign_id,sent_at,error,meta&order=sent_at.desc,id.desc`),
        rows<Reply>(`${base}&direction=eq.inbound${when}&select=id,contact,campaign_id,sent_at,body,meta&order=sent_at.desc,id.desc`, 10_000),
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

export const GET = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const sp = new URL(req.url).searchParams;
    const wanted = sp.get("campaign_id");
    const campaign = wanted && /^[0-9a-f-]{36}$/i.test(wanted) ? wanted : null;
    if (campaign) await ownCampaign(s.workspaceId, campaign);
    const range = readRange(sp);
    const tz = (sp.get("tz") || "UTC").slice(0, 64);

    const before: ServerRange | null = range.from ? { from: new Date(2 * Date.parse(range.from) - Date.parse(range.to ?? new Date().toISOString())).toISOString(), to: new Date(Date.parse(range.from) - 1).toISOString() } : null;
    const campaigns = await db.get<{ id: string; name: string; status: string }[]>(`campaigns?workspace_id=${eq(s.workspaceId)}&channel=eq.whatsapp&select=id,name,status&order=created_at.desc&limit=200`);
    const ids = campaign ? [campaign] : campaigns.map((c) => c.id);
    const [now, prior, stopped] = await Promise.all([
        load(s.workspaceId, campaign, range),
        before ? load(s.workspaceId, campaign, before) : null,
        ids.length
            ? rows<StoppedRow>(`campaign_leads?campaign_id=in.(${ids.map(encodeURIComponent).join(",")})&status=eq.failed${rangeFilter("updated_at", range)}&select=failure_category,last_error,failure_code&order=updated_at.desc,id.desc`, 10_000)
            : { rows: [] as StoppedRow[], truncated: false },
    ]);
    const countryOf = (contact: string) => {
        const r = readPhone(contact);
        return r.ok ? r.country : null;
    };
    const current = computeAnalytics({ ...now, stopped: stopped.rows, tz, countryOf, from: range.from, to: range.to ?? new Date().toISOString(), truncated: now.truncated || stopped.truncated });
    const names = new Map(campaigns.map((c) => [c.id, c.name]));
    return {
        ...current,
        campaigns: current.campaigns.map((c) => ({ ...c, name: names.get(c.key) ?? "A deleted campaign" })),
        previous: prior && !prior.truncated ? computeAnalytics({ ...prior, stopped: [], tz, countryOf: () => null }).totals : null,
        options: campaigns.map(({ id, name }) => ({ id, name })),
        empty: JSON.stringify(current.totals) === JSON.stringify(zero()),
    };
});
