import { HttpError, handle, requireWorkspace } from "@/lib/platform/api";
import { xlsxToCsv } from "@/lib/voice/campaigns/xlsx";

export const runtime = "nodejs";

const MAX = 4_000_000; // Vercel functions accept request bodies up to 4.5 MB

/** POST multipart { file: .xlsx } → { csv } (first sheet). The browser then maps columns as for a CSV. */
export const POST = handle(async (req) => {
    await requireWorkspace();
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Choose an .xlsx file to upload.");
    if (file.size > MAX) throw new HttpError(413, "File too large. Use a file under 4 MB (or save it as CSV).");
    const buf = await file.arrayBuffer();
    // .xlsx is a zip ("PK"); anything else (old .xls, a renamed CSV, HTML export) can't be read as Excel
    const head = new Uint8Array(buf.slice(0, 2));
    if (head[0] !== 0x50 || head[1] !== 0x4b) {
        throw new HttpError(400, "This isn't a real .xlsx file (old .xls files and renamed CSVs can't be read). In Excel use File → Save As → Excel Workbook (.xlsx), or save as CSV.");
    }
    try {
        const csv = await xlsxToCsv(buf);
        if (!csv.trim()) throw new HttpError(400, "The first sheet is empty. Put your leads on the first sheet, with the column names in row 1.");
        return { csv };
    } catch (e) {
        if (e instanceof HttpError) throw e;
        console.error("[leads/parse]", (e as Error).message);
        throw new HttpError(400, "Could not read this Excel file. Open it in Excel or Google Sheets and save it again as .xlsx (or CSV).");
    }
});
