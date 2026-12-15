import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { getCampaign } from "@/lib/voice/campaigns/campaigns";
import { EXAMPLE_PHONE_DIGITS, getValues, tabRange } from "@/lib/voice/sheets/google";

const MAX_ROWS = 2000; // same ceiling as one lead upload

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * The connected sheet's rows as CSV text, so the normal "match your columns" step handles them exactly
 * like an uploaded file. The sheet always comes from the campaign's own saved connection.
 */
export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
    const s = await requireRealWorkspace();
    const c = await getCampaign(s.workspaceId, (await ctx.params).id);
    if (!c.sheet_id || !c.sheet_tab) throw new HttpError(400, "Connect a Google Sheet first.");
    const values = await getValues(c.sheet_id, tabRange(c.sheet_tab, `A1:ZZ${MAX_ROWS + 1}`));
    const width = Math.max(0, ...values.map((r) => r.length));
    // the columns ScalePods fills in (status, sentiment…) are results, not lead data: they are not imported
    const results = new Set(Object.values((c.sheet_columns ?? {}) as Record<string, string>).map((h) => String(h).trim().toLowerCase()));
    const keep = Array.from({ length: width }, (_, i) => i).filter((i) => !results.has(String(values[0]?.[i] ?? "").trim().toLowerCase()));
    const phoneAt = keep.findIndex((i) => String(values[0]?.[i] ?? "").trim().toLowerCase() === String(c.sheet_phone_col ?? "Phone").trim().toLowerCase());
    const rows = values
        .map((r) => keep.map((i) => (r[i] ?? "").trim()))
        .map((r, i) => {
            // Sheets turns a typed "+9198…" into the formula =9198… when the cell is not text: put the + back
            if (i > 0 && phoneAt >= 0) {
                const v = r[phoneAt].replace(/^=+/, "").replace(/^'/, "").trim();
                r[phoneAt] = /^[1-9]\d{10,14}$/.test(v) ? `+${v}` : v;
            }
            return r;
        })
        // the example row of a ready-made sheet is never imported
        .filter((r, i) => i === 0 || (r.some(Boolean) && !(phoneAt >= 0 && r[phoneAt].replace(/\D/g, "") === EXAMPLE_PHONE_DIGITS)));
    if (rows.length < 2) throw new HttpError(400, "The sheet has no leads yet. Put the column names in row 1 and one lead per row.");
    if (values.length > MAX_ROWS) throw new HttpError(400, `Import at most ${MAX_ROWS} leads at a time. Remove some rows from the sheet or use a second tab.`);
    return { csv: rows.map((r) => r.map(csvCell).join(",")).join("\n"), rows: rows.length - 1 };
});
