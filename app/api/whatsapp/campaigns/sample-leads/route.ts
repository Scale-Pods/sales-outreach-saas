import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { leadPlace } from "@/lib/whatsapp/lead-hours";
import { readInput } from '@/lib/validation/input';

/**
 * The leads a campaign's editor previews against, with every field and uploaded column, so the page
 * can show each lead's real values for each variable and who would be skipped.
 *   GET ?campaign_id=…  → the campaign's enrolled leads
 *   GET ?list_id=…      → a lead list's members who have a WhatsApp number
 *   GET (neither)       → the workspace's leads with a WhatsApp number
 *   POST { lead_ids }   → the leads just uploaded in the editor, before they're in a campaign
 * Returns at most 200 leads (newest first) and the total, so the page can say "based on 200 of 1,240".
 */
export const dynamic = "force-dynamic";

const LIMIT = 200;
const COLS = "id,first_name,last_name,company,job_title,email,website,city,state,country,timezone,timezone_source,phone_e164,custom_fields,custom_variables";
const isId = (v: string | null) => Boolean(v && /^[0-9a-f-]{36}$/i.test(v));

async function columnLabels(workspaceId: string): Promise<Record<string, string>> {
    const [row] = await db
        .get<{ value: Record<string, string> | null }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=eq.whatsapp.column_labels&select=value&limit=1`)
        .catch(() => []);
    return row?.value && typeof row.value === "object" ? row.value : {};
}

/** Each lead with where they are, for the hours they can be messaged. */
const placed = <T extends Record<string, any>>(leads: T[]) => leads.map((l) => ({ ...l, place: leadPlace(l) }));

const Uploaded = z.object({ lead_ids: z.array(z.string().uuid()).min(1).max(5000) });

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const parsed = Uploaded.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Upload your leads first.");
    const ids = [...new Set(parsed.data.lead_ids)];
    const leads = await db.get<{ id: string }[]>(`leads?workspace_id=${eq(s.workspaceId)}&id=in.(${ids.slice(0, LIMIT).map(encodeURIComponent).join(",")})&select=${COLS}`);
    // in the order of the file
    const at = new Map(ids.map((id, i) => [id, i]));
    leads.sort((a, b) => at.get(a.id)! - at.get(b.id)!);
    return { scope: "upload", total: ids.length, leads: placed(leads), labels: await columnLabels(s.workspaceId) };
});

export const GET = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const sp = new URL(req.url).searchParams;
    const campaignId = sp.get("campaign_id");
    const listId = sp.get("list_id");
    const ws = eq(s.workspaceId);

    let ids: string[] | null = null;
    let scope: "campaign" | "list" | "workspace" = "workspace";
    let total = 0;

    if (isId(campaignId)) {
        const [camp] = await db.get<{ id: string }[]>(`campaigns?id=${eq(campaignId!)}&workspace_id=${ws}&select=id&limit=1`);
        if (!camp) throw new HttpError(404, "That campaign isn't in this workspace.");
        const rows = await db.get<{ lead_id: string }[]>(`campaign_leads?campaign_id=${eq(campaignId!)}&select=lead_id&order=id.desc&limit=${LIMIT}`);
        if (rows.length) {
            ids = rows.map((r) => r.lead_id);
            scope = "campaign";
            total = await db.count(`campaign_leads?campaign_id=${eq(campaignId!)}`).catch(() => rows.length);
        }
    }
    if (!ids && isId(listId)) {
        const [list] = await db.get<{ id: string }[]>(`lead_lists?id=${eq(listId!)}&workspace_id=${ws}&select=id&limit=1`);
        if (!list) throw new HttpError(404, "That lead list isn't in this workspace.");
        const members = await db.get<{ lead_id: string }[]>(`lead_list_members?list_id=${eq(listId!)}&select=lead_id&limit=2000`);
        ids = members.map((m) => m.lead_id);
        scope = "list";
    }

    let leads: Record<string, unknown>[] = [];
    if (ids) {
        for (let i = 0; i < ids.length && leads.length < LIMIT; i += 200) {
            const chunk = ids.slice(i, i + 200);
            if (!chunk.length) break;
            const phoneOnly = scope === "list" ? "&phone_e164=not.is.null" : "";
            leads.push(...(await db.get<Record<string, unknown>[]>(`leads?workspace_id=${ws}&id=in.(${chunk.map(encodeURIComponent).join(",")})${phoneOnly}&select=${COLS}`)));
        }
        leads = leads.slice(0, LIMIT);
        if (scope === "list") total = leads.length < LIMIT ? leads.length : ids.length;
    } else {
        leads = await db.get<Record<string, unknown>[]>(`leads?workspace_id=${ws}&phone_e164=not.is.null&select=${COLS}&order=created_at.desc&limit=${LIMIT}`);
        total = await db.count(`leads?workspace_id=${ws}&phone_e164=not.is.null`).catch(() => leads.length);
    }

    return { scope, total: Math.max(total, leads.length), leads: placed(leads), labels: await columnLabels(s.workspaceId) };
});
