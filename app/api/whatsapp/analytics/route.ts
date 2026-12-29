import { handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { readRange, rangeFilter, type ServerRange } from "@/lib/date-range";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { ownCampaign } from "@/lib/whatsapp/campaign-admin";
import { computeAnalytics, zero, type StoppedRow } from "@/lib/whatsapp/analytics";
import { loadWhatsAppMessages, readRows } from "@/lib/whatsapp/analytics-data";
import { readPhone } from "@/lib/leads/phone";

/**
 * GET ?campaign_id=<uuid>&from=…&to=…&tz=Asia/Kolkata → what campaign messages did: sent, delivered, read,
 * failed and why, replies and what they said, by day, campaign, step and country, with the period before
 * for comparison. Reads at most 30,000 messages a side; past that `truncated` is true and the newest count.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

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
        loadWhatsAppMessages(s.workspaceId, campaign, range),
        before ? loadWhatsAppMessages(s.workspaceId, campaign, before) : null,
        ids.length
            ? readRows<StoppedRow>(`campaign_leads?campaign_id=in.(${ids.map(encodeURIComponent).join(",")})&status=eq.failed${rangeFilter("updated_at", range)}&select=failure_category,last_error,failure_code&order=updated_at.desc,id.desc`, 10_000)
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
