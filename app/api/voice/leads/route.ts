import { readRange } from "@/lib/date-range";
import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";

/**
 * The workspace's leads with their voice outcome (Supabase view voice_campaign_lead_status).
 *   GET ?q=&status=&campaign=&page=0&from=&to= (leads added or called in that period) → { leads, hasMore, statuses: {status: count}, campaigns }
 */
const PAGE = 50;
const clean = (v: string) => v.replace(/[(),*%\\]/g, " ").trim().slice(0, 80);

export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const sp = new URL(req.url).searchParams;
    const q = clean(sp.get("q") || "");
    const status = sp.get("status") || "";
    const campaign = sp.get("campaign") || "";
    const page = Math.max(0, Math.min(1000, Number(sp.get("page")) || 0));
    const ws = eq(s.workspaceId);

    const range = readRange(sp);
    const within = (col: string) => [range.from && `${col}.gte.${encodeURIComponent(range.from)}`, range.to && `${col}.lte.${encodeURIComponent(range.to)}`].filter(Boolean).join(",");
    const dated = range.from || range.to ? `or(and(${within("created_at")}),and(${within("last_call_at")}))` : "";

    let filter = `workspace_id=${ws}`;
    if (campaign) filter += `&campaign_id=${eq(campaign)}`;
    if (status === "__none") filter += `&voice_lead_status=is.null`;
    else if (status) filter += `&voice_lead_status=${eq(status)}`;
    const conditions = dated ? [dated] : [];
    if (q) {
        const like = `*${encodeURIComponent(q)}*`;
        conditions.push(`or(first_name.ilike.${like},last_name.ilike.${like},phone.ilike.${like},company.ilike.${like},email.ilike.${like})`);
    }
    if (conditions.length) filter += `&and=(${conditions.join(",")})`;

    const [rows, all, campaigns] = await Promise.all([
        db.get<any[]>(
            `voice_campaign_lead_status?${filter}&select=campaign_lead_id,campaign_id,lead_id,first_name,last_name,company,phone,email,voice_lead_status,last_sentiment,last_call_at,last_call_status,total_calls,connected_calls,next_call_at,voice_stopped_at,voice_stop_reason,call_reply_track,created_at&order=last_call_at.desc.nullslast,created_at.desc&offset=${page * PAGE}&limit=${PAGE + 1}`,
        ),
        db.get<{ voice_lead_status: string | null }[]>(`voice_campaign_lead_status?workspace_id=${ws}${campaign ? `&campaign_id=${eq(campaign)}` : ""}${dated ? `&and=(${dated})` : ""}&select=voice_lead_status&limit=20000`),
        db.get<{ id: string; name: string }[]>(`campaigns?workspace_id=${ws}&voice_enabled=is.true&select=id,name&order=created_at.desc`),
    ]);
    const statuses: Record<string, number> = {};
    for (const r of all) {
        const k = r.voice_lead_status || "__none";
        statuses[k] = (statuses[k] ?? 0) + 1;
    }
    const names = new Map(campaigns.map((c) => [c.id, c.name]));
    return {
        leads: rows.slice(0, PAGE).map((r) => ({ ...r, campaign_name: names.get(r.campaign_id) ?? null, email: String(r.email || "").endsWith("@phone.invalid") ? null : r.email })),
        hasMore: rows.length > PAGE,
        total: all.length,
        statuses,
        campaigns,
    };
});
