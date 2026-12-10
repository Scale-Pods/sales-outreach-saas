/**
 * Excel (.xlsx) for voice campaign leads, done on the server so the browser never has to download the
 * Excel library (a lazily loaded browser chunk can go missing after a new deploy → "ChunkLoadError").
 */
import ExcelJS from "exceljs";

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Leads template: one column per field / agent variable; the phone column is Text so Excel keeps every digit. */
export async function buildLeadsTemplate(columns: string[], sample: string[]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Leads");
    ws.columns = columns.map((c) => ({ header: c, key: c, width: c === "phone" ? 20 : 18 }));
    const phoneCol = Math.max(1, columns.indexOf("phone") + 1);
    ws.getColumn(phoneCol).numFmt = "@"; // text — Excel never turns it into 9.19E+11
    ws.addRow(columns.map((_, i) => sample[i] ?? ""));
    for (let r = 2; r <= 2000; r++) ws.getCell(r, phoneCol).numFmt = "@";
    ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7C3AED" } };
    ws.getCell(1, phoneCol).note = "Type the number with + and country code, e.g. +919373329763 or +14155550123. This column is formatted as Text so Excel keeps every digit.";
    ws.views = [{ state: "frozen", ySplit: 1 }];
    return Buffer.from(await wb.xlsx.writeBuffer());
}

function cellText(v: unknown): string {
    if (v == null) return "";
    if (typeof v === "number") return Number.isInteger(v) ? v.toFixed(0) : String(v);
    if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
    if (v instanceof Date) return v.toISOString();
    if (typeof v === "object") {
        const o = v as { text?: unknown; result?: unknown; richText?: { text: string }[]; hyperlink?: string; error?: string };
        if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("");
        if (o.text !== undefined) return cellText(o.text);
        if (o.result !== undefined) return cellText(o.result);
        if (o.hyperlink) return String(o.hyperlink).replace(/^mailto:/, "");
        return "";
    }
    return String(v);
}

/** First sheet with data → CSV text (numbers keep all their digits, formulas give their result). */
export async function xlsxToCsv(data: ArrayBuffer): Promise<string> {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(data);
    const ws = wb.worksheets.find((w) => w.actualRowCount > 0) ?? wb.worksheets[0];
    if (!ws) return "";
    const width = Math.min(200, ws.actualColumnCount || ws.columnCount);
    const lines: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
        const cells: string[] = [];
        for (let c = 1; c <= width; c++) cells.push(csvCell(cellText(row.getCell(c).value).trim()));
        if (cells.some(Boolean)) lines.push(cells.join(","));
    });
    return lines.join("\n");
}
