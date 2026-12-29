import { handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { db, eq } from "@/lib/supabase/admin";
import { z } from "zod";
import { HttpError } from "@/lib/platform/api";
import { LEAD_FIELDS, leadColumns, leadValue, type LeadLike } from "@/lib/whatsapp/variables";
import { readInput } from '@/lib/validation/input';

/**
 * GET ?campaign_id=<uuid> → built-in lead fields and uploaded custom columns with exact counts
 * and one sample value. When `campaign_id` is passed and has enrolled leads, counts come from
 * that campaign's leads; otherwise from the workspace's most recent 1,000 leads.
 * Also attaches saved user-friendly custom column labels from workspace_settings.
 * PUT { labels: { column_key: "Name you want" } } → saves those names (empty name = back to the column key).
 */
export const dynamic = "force-dynamic";

type LeadRow = LeadLike;

const SELECT_COLS = "first_name,last_name,company,job_title,email,website,city,state,country,custom_fields,custom_variables";

export const GET = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const campaignId = new URL(req.url).searchParams.get("campaign_id")?.trim() || "";

    let rows: LeadRow[] = [];
    let scope: "campaign" | "workspace" = "workspace";

    if (campaignId && /^[0-9a-f-]{36}$/i.test(campaignId)) {
        const enrolled = await db
            .get<{ lead_id: string }[]>(
                `campaign_leads?campaign_id=${eq(campaignId)}&workspace_id=${eq(s.workspaceId)}&select=lead_id&limit=1000`,
            )
            .catch(() => []);
        if (enrolled.length) {
            const ids = [...new Set(enrolled.map((e) => e.lead_id).filter(Boolean))];
            for (let i = 0; i < ids.length; i += 200) {
                const chunk = ids.slice(i, i + 200);
                const batch = await db
                    .get<LeadRow[]>(`leads?workspace_id=${eq(s.workspaceId)}&id=in.(${chunk.map(encodeURIComponent).join(",")})&select=${SELECT_COLS}`)
                    .catch(() => []);
                rows.push(...batch);
            }
            if (rows.length) scope = "campaign";
        }
    }

    if (!rows.length) {
        rows = await db
            .get<LeadRow[]>(`leads?workspace_id=${eq(s.workspaceId)}&select=${SELECT_COLS}&order=created_at.desc&limit=1000`)
            .catch(() => []);
    }

    const [labelSetting] = await db
        .get<{ value: Record<string, string> | null }[]>(
            `workspace_settings?workspace_id=${eq(s.workspaceId)}&key=eq.whatsapp.column_labels&select=value&limit=1`,
        )
        .catch(() => []);
    const labels: Record<string, string> = labelSetting?.value && typeof labelSetting.value === "object" ? labelSetting.value : {};

    const fields = LEAD_FIELDS.map((f) => {
        let count = 0;
        let sample = "";
        for (const r of rows) {
            const v = leadValue(r, f.key).trim();
            if (v) {
                count++;
                if (!sample) sample = v.slice(0, 60);
            }
        }
        return { ...f, count, sample };
    }).sort((a, b) => b.count - a.count);

    const seen = new Map<string, { count: number; sample: string }>();
    for (const r of rows) {
        for (const [k, v] of Object.entries(leadColumns(r))) {
            if (v === null || v === undefined || v === "" || typeof v === "object") continue;
            if (/password|token|secret/i.test(k)) continue;
            const hit = seen.get(k) ?? { count: 0, sample: String(v).slice(0, 60) };
            hit.count++;
            seen.set(k, hit);
        }
    }
    const custom = [...seen.entries()]
        .map(([key, v]) => ({ key, label: labels[key] || key, ...v }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 60);

    return { fields, custom, leads_checked: rows.length, scope };
});

const Labels = z.object({ labels: z.record(z.string().max(64), z.string().max(40)) });

export const PUT = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const parsed = Labels.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Send the column names to save.");
    const [row] = await db
        .get<{ value: Record<string, string> | null }[]>(`workspace_settings?workspace_id=${eq(s.workspaceId)}&key=eq.whatsapp.column_labels&select=value&limit=1`)
        .catch(() => []);
    const next: Record<string, string> = { ...(row?.value && typeof row.value === "object" ? row.value : {}) };
    for (const [key, label] of Object.entries(parsed.data.labels)) {
        const clean = label.replace(/[\u0000-\u001f<>]/g, "").trim();
        if (clean) next[key] = clean;
        else delete next[key];
    }
    if (Object.keys(next).length > 200) throw new HttpError(400, "Too many column names saved.");
    await db.insert(
        "workspace_settings",
        { workspace_id: s.workspaceId, key: "whatsapp.column_labels", value: next, updated_by: s.userId, updated_at: new Date().toISOString() },
        { upsert: "workspace_id,key" },
    );
    return { labels: next };
});
