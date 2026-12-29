import { handle, UUID } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";
import { readRange, rangeFilter } from "@/lib/date-range";
import { voiceCosts } from "@/lib/voice/costs";
import { providerBills } from "@/lib/admin/provider-costs";

type Row = { workspace_id: string | null; key_owner: string; provider: string; model: string; feature: string; input_tokens: number; cached_input_tokens: number; output_tokens: number; cost_usd: number | null; created_at: string };

/**
 * ?from=&to= | ?range=all — AI spend on the platform's own OpenAI / Claude keys, by provider, model, feature,
 * workspace and day, plus what the providers themselves billed (when an admin key is set).
 * ?workspace=<id> — one client: their call costs (Vapi, Twilio, AI) and what their AI use cost the platform.
 */
export const GET = handle(async (req) => {
    await requirePortalAdmin();
    const q = new URL(req.url).searchParams;
    const range = readRange(q);
    const ws = q.get("workspace") ?? "";
    const one = UUID.test(ws) ? ws : null;

    const rows: Row[] = [];
    let missing = false;
    try {
        for (let offset = 0; offset < 100_000; offset += 1000) {
            const page = await db.get<Row[]>(
                `ai_usage_log?key_owner=eq.platform${one ? `&workspace_id=${eq(one)}` : ""}${rangeFilter("created_at", range)}&select=workspace_id,key_owner,provider,model,feature,input_tokens,cached_input_tokens,output_tokens,cost_usd,created_at&order=created_at.desc&limit=1000&offset=${offset}`,
            );
            rows.push(...page);
            if (page.length < 1000) break;
        }
    } catch (e) {
        if (!/ai_usage_log|PGRST205|42P01/.test((e as Error).message)) throw e;
        missing = true;
    }

    const group = (key: (r: Row) => string) => {
        const m = new Map<string, { name: string; calls: number; input: number; output: number; cost: number; unpriced: number }>();
        for (const r of rows) {
            const k = key(r);
            const x = m.get(k) ?? { name: k, calls: 0, input: 0, output: 0, cost: 0, unpriced: 0 };
            x.calls++;
            x.input += r.input_tokens + r.cached_input_tokens;
            x.output += r.output_tokens;
            x.cost += Number(r.cost_usd ?? 0);
            if (r.cost_usd === null) x.unpriced++;
            m.set(k, x);
        }
        return [...m.values()].sort((a, b) => b.cost - a.cost);
    };

    const platform = {
        missing,
        total: rows.reduce((n, r) => n + Number(r.cost_usd ?? 0), 0),
        calls: rows.length,
        byProvider: group((r) => r.provider),
        byModel: group((r) => r.model),
        byFeature: group((r) => r.feature),
        byDay: group((r) => r.created_at.slice(0, 10)).sort((a, b) => b.name.localeCompare(a.name)),
    };

    if (one) return q.get("calls") === "0" ? { platform } : { platform, voice: await voiceCosts(one, range) };

    const names = new Map((await db.get<{ id: string; name: string }[]>("workspaces?select=id,name&limit=1000")).map((w) => [w.id, w.name]));
    return {
        platform,
        byWorkspace: group((r) => (r.workspace_id ? (names.get(r.workspace_id) ?? "Deleted workspace") : "Not tied to a workspace")),
        billed: await providerBills(range),
    };
});
