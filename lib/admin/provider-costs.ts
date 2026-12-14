/**
 * What OpenAI and Anthropic themselves say was spent, from their cost APIs. Needs an organisation
 * admin key (OPENAI_ADMIN_KEY, ANTHROPIC_ADMIN_KEY): normal API keys cannot read costs.
 */
import type { ServerRange } from "@/lib/date-range";

export type Bill = { provider: "OpenAI" | "Claude"; env: string; configured: boolean; total: number | null; error: string | null; items: { name: string; cost: number }[] };

const DAY = 86_400_000;

type Item = { name: string; cost: number };

async function openAi(key: string, from: number, to: number): Promise<Item[]> {
    const items: Item[] = [];
    let page = "";
    for (let i = 0; i < 10; i++) {
        const url = new URL("https://api.openai.com/v1/organization/costs");
        url.searchParams.set("start_time", String(Math.floor(from / 1000)));
        url.searchParams.set("end_time", String(Math.ceil(to / 1000)));
        url.searchParams.set("limit", "31");
        url.searchParams.append("group_by", "line_item");
        if (page) url.searchParams.set("page", page);
        const r = await fetch(url, { headers: { Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
        const d = (await r.json().catch(() => ({}))) as any;
        if (!r.ok) throw new Error(d?.error?.message || `HTTP ${r.status}`);
        for (const bucket of d.data ?? []) for (const x of bucket.results ?? []) items.push({ name: x.line_item || "Other", cost: Number(x.amount?.value ?? 0) });
        if (!d.has_more || !d.next_page) break;
        page = d.next_page;
    }
    return items;
}

async function anthropic(key: string, from: number, to: number): Promise<Item[]> {
    const items: Item[] = [];
    let page = "";
    for (let i = 0; i < 10; i++) {
        const url = new URL("https://api.anthropic.com/v1/organizations/cost_report");
        url.searchParams.set("starting_at", new Date(from).toISOString());
        url.searchParams.set("ending_at", new Date(to).toISOString());
        url.searchParams.set("limit", "31");
        url.searchParams.append("group_by[]", "description");
        if (page) url.searchParams.set("page", page);
        const r = await fetch(url, { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
        const d = (await r.json().catch(() => ({}))) as any;
        if (!r.ok) throw new Error(d?.error?.message || `HTTP ${r.status}`);
        // amounts are in cents
        for (const bucket of d.data ?? []) for (const x of bucket.results ?? []) items.push({ name: x.model || x.description || "Other", cost: Number(x.amount ?? 0) / 100 });
        if (!d.has_more || !d.next_page) break;
        page = d.next_page;
    }
    return items;
}

export async function providerBills(range: ServerRange): Promise<Bill[]> {
    // both APIs report whole UTC days; "all time" means the last 180 days
    const to = range.to ? Date.parse(range.to) : Date.now() + DAY;
    const from = Math.floor((range.from ? Date.parse(range.from) : Date.now() - 180 * DAY) / DAY) * DAY;
    const one = async (provider: Bill["provider"], env: string, load: typeof openAi): Promise<Bill> => {
        const key = process.env[env]?.trim();
        if (!key) return { provider, env, configured: false, total: null, error: null, items: [] };
        try {
            const sums = new Map<string, number>();
            for (const i of await load(key, from, to)) sums.set(i.name, (sums.get(i.name) ?? 0) + i.cost);
            const items = [...sums].map(([name, cost]) => ({ name, cost })).sort((a, b) => b.cost - a.cost);
            return { provider, env, configured: true, total: items.reduce((n, i) => n + i.cost, 0), error: null, items: items.slice(0, 20) };
        } catch (e) {
            return { provider, env, configured: true, total: null, error: (e as Error).message.slice(0, 200), items: [] };
        }
    };
    return Promise.all([one("OpenAI", "OPENAI_ADMIN_KEY", openAi), one("Claude", "ANTHROPIC_ADMIN_KEY", anthropic)]);
}
