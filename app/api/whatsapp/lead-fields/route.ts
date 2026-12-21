import { handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { db, eq } from "@/lib/supabase/admin";
import { LEAD_FIELDS } from "@/lib/whatsapp/variables";

/**
 * GET → the values a campaign step can fill a template variable with: the built-in lead fields and the
 * columns that came in with lead uploads (leads.custom_fields), with how many leads have each and one
 * sample value. Read from the workspace's most recent 1,000 leads.
 */
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    const rows = await db
        .get<{ custom_fields: Record<string, unknown> | null }[]>(
            `leads?workspace_id=${eq(s.workspaceId)}&custom_fields=not.is.null&select=custom_fields&order=created_at.desc&limit=1000`,
        )
        .catch(() => []);
    const seen = new Map<string, { count: number; sample: string }>();
    for (const r of rows) {
        for (const [k, v] of Object.entries(r.custom_fields || {})) {
            if (v === null || v === undefined || v === "" || typeof v === "object") continue;
            if (/password|token|secret/i.test(k)) continue;
            const hit = seen.get(k) ?? { count: 0, sample: String(v).slice(0, 60) };
            hit.count++;
            seen.set(k, hit);
        }
    }
    const custom = [...seen.entries()]
        .map(([key, v]) => ({ key, ...v }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 60);
    return { fields: LEAD_FIELDS, custom, leads_checked: rows.length };
});
