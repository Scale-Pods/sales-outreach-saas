import { shownPhone } from "@/lib/leads/shown-phone";
import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { cleanEmail } from "@/lib/outreach/person";
import { screenLeads } from "@/lib/outreach/screen";
import { restStore } from "@/lib/outreach/store";
import { ENROL_LIMIT } from "@/lib/outreach/enrol";

/**
 * The workspace's leads, over every channel.
 *   GET ?q=&has=email|phone|both&page=0 → { leads (with their campaigns and whether they're blocked or replied), total }
 *   GET ?ids=1&q=&has=                  → { ids } of everyone who matches, for "select all" (up to 5,000)
 */
export const dynamic = "force-dynamic";

const PAGE = 50;
const clean = (v: string) => v.replace(/[(),*%\\"]/g, " ").trim().slice(0, 80);

export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const sp = new URL(req.url).searchParams;
    const q = clean(sp.get("q") || "");
    const has = sp.get("has") || "";
    let filter = `workspace_id=${eq(s.workspaceId)}`;
    if (has === "email" || has === "both") filter += "&email=not.is.null&email=not.ilike.*%40phone.invalid";
    if (has === "phone" || has === "both") filter += "&phone_e164=not.is.null";
    if (q) {
        const like = `*${encodeURIComponent(q)}*`;
        filter += `&or=(first_name.ilike.${like},last_name.ilike.${like},email.ilike.${like},company.ilike.${like},phone.ilike.${like},phone_e164.ilike.${like})`;
    }

    if (sp.get("ids") === "1") {
        const ids: string[] = [];
        for (let offset = 0; offset < ENROL_LIMIT; offset += 1000) {
            const rows = await db.get<{ id: string }[]>(`leads?${filter}&select=id&order=created_at.desc,id.desc&limit=1000&offset=${offset}`);
            ids.push(...rows.map((r) => r.id));
            if (rows.length < 1000) break;
        }
        return { ids };
    }

    const page = Math.max(0, Math.min(10_000, Number(sp.get("page")) || 0));
    const [rows, total] = await Promise.all([
        db.get<any[]>(`leads?${filter}&select=*&order=created_at.desc,id.desc&limit=${PAGE}&offset=${page * PAGE}`),
        db.count(`leads?${filter}`),
    ]);
    const ids = rows.map((r) => r.id);
    const enrolments = ids.length ? await db.get<{ lead_id: string; campaign_id: string; status: string }[]>(`campaign_leads?workspace_id=${eq(s.workspaceId)}&lead_id=in.(${ids.join(",")})&select=lead_id,campaign_id,status&limit=1000`) : [];
    const campaignIds = [...new Set(enrolments.map((e) => e.campaign_id))];
    const campaigns = campaignIds.length ? await db.get<any[]>(`campaigns?workspace_id=${eq(s.workspaceId)}&id=in.(${campaignIds.join(",")})&select=*`) : [];
    const byId = new Map(campaigns.map((c) => [c.id, c]));
    const screened = await screenLeads(restStore, s.workspaceId, rows);
    return {
        total,
        page,
        page_size: PAGE,
        leads: rows.map((r) => ({
            id: r.id,
            name: [r.first_name, r.last_name].filter(Boolean).join(" "),
            company: r.company ?? null,
            email: cleanEmail(r.email),
            phone: shownPhone(r.phone_e164) ?? shownPhone(r.phone),
            blocked: screened.blocked.has(r.id),
            replied: screened.replied.has(r.id),
            campaigns: enrolments
                .filter((e) => e.lead_id === r.id && byId.has(e.campaign_id))
                .map((e) => {
                    const c = byId.get(e.campaign_id);
                    return { id: c.id, name: c.name, channel: c.voice_enabled ? "voice" : c.channel === "whatsapp" ? "whatsapp" : "email", status: e.status };
                }),
        })),
    };
});
