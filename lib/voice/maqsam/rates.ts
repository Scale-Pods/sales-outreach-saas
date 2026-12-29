/**
 * Maqsam's rate card (what a minute costs per destination). Maqsam has no pricing API, so its sheet is
 * uploaded by the ScalePods team (PDF, Excel, CSV or JSON) and kept in platform_settings; the sheet that
 * came with the contract is built in, so the table works before anyone uploads anything.
 */
import { HttpError } from "@/lib/platform/api";
import { SupabaseError, db } from "@/lib/supabase/admin";
import DEFAULT_ROWS from "./default-rates.json";
import type { MaqsamRateCard, MaqsamRateRow } from "./rates-shared";

export * from "./rates-shared";

const KEY = "maqsam.rates";
const MAX_ROWS = 6000;

export const defaultCard = (): MaqsamRateCard => ({ currency: "USD", unit: "per minute", source: "Maqsam billing plan (built in)", updatedAt: "2026-12-21T00:00:00.000Z", rows: DEFAULT_ROWS as MaqsamRateRow[] });

let cached: { at: number; card: MaqsamRateCard } | null = null;

export async function getRateCard(): Promise<MaqsamRateCard> {
    if (cached && Date.now() - cached.at < 60_000) return cached.card;
    const rows = await db.get<{ value: MaqsamRateCard }[]>(`platform_settings?key=eq.${KEY}&select=value`).catch(() => []);
    const v = rows[0]?.value;
    const card = v?.rows?.length ? v : defaultCard();
    cached = { at: Date.now(), card };
    return card;
}

export async function saveRateCard(card: MaqsamRateCard, by: string) {
    try {
        await db.insert("platform_settings", { key: KEY, value: card, updated_by: by, updated_at: new Date().toISOString() }, { upsert: "key" });
    } catch (e) {
        if (e instanceof SupabaseError && /platform_settings|schema cache|does not exist/i.test(e.message)) throw new HttpError(503, "Run supabase/migrations/shared/20261221_platform_settings.sql in the Supabase SQL editor first.");
        throw e;
    }
    cached = null;
}

export async function resetRateCard() {
    await db.remove(`platform_settings?key=eq.${KEY}`).catch(() => undefined);
    cached = null;
}

/* ───────── reading an uploaded sheet ───────── */

const num = (v: unknown) => {
    const n = Number(String(v ?? "").replace(/[^\d.\-]/g, ""));
    return String(v ?? "").trim() !== "" && Number.isFinite(n) ? n : NaN;
};
const kind = (v: unknown): "Outbound" | "Inbound" | null => (/^in/i.test(String(v ?? "").trim()) ? "Inbound" : /^out/i.test(String(v ?? "").trim()) ? "Outbound" : null);

/** Lines such as "Outbound United Arab Emirates 971 0.14" (the PDF text). */
export function parseRateText(text: string) {
    const rows: MaqsamRateRow[] = [];
    const skipped: string[] = [];
    // a PDF can give one long run of text with no line breaks, so each row is cut at its Outbound / Inbound marker
    const flat = text.replace(/\s+/g, " ").trim();
    for (const chunk of flat.split(/(?=\b(?:Outbound|Inbound)\b)/i)) {
        const line = chunk.trim();
        if (!/^(Outbound|Inbound)\b/i.test(line)) continue;
        const m = /^(Outbound|Inbound)\s+(.*?)\s*\b(\d{1,9})\s+(\d+(?:\.\d+)?)(?:\s|$)/i.exec(line);
        if (!m) {
            skipped.push(line.slice(0, 120));
            continue;
        }
        rows.push({ type: kind(m[1])!, country: m[2].trim() || "Unspecified", prefix: m[3], rate: Number(m[4]) });
    }
    return { rows, skipped };
}

/** A sheet with the columns Type, Category, Country, Specifier, Prefix, Rate (any order, any case). */
function parseTable(table: Record<string, unknown>[]) {
    const rows: MaqsamRateRow[] = [];
    const skipped: string[] = [];
    for (const r of table) {
        const f = Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toLowerCase(), v]));
        const prefix = String(f.prefix ?? f["dial code"] ?? f.code ?? "").replace(/\D/g, "");
        const rate = num(f.rate ?? f.price ?? f["rate per minute"] ?? f.cost);
        const country = String(f.country ?? f.destination ?? "").trim() || "Unspecified";
        if (!prefix || prefix.length > 9 || !Number.isFinite(rate)) {
            if (Object.values(r).some((v) => String(v ?? "").trim())) skipped.push(JSON.stringify(r).slice(0, 120));
            continue;
        }
        rows.push({ type: kind(f.type ?? f.direction) ?? "Outbound", country, prefix, rate });
    }
    return { rows, skipped };
}

export async function parseRateFile(name: string, bytes: Uint8Array): Promise<{ rows: MaqsamRateRow[]; skipped: string[]; currency?: "USD" | "AED" }> {
    const ext = name.toLowerCase().split(".").pop() ?? "";
    let out: { rows: MaqsamRateRow[]; skipped: string[]; currency?: "USD" | "AED" };
    if (ext === "pdf") {
        const { extractText, getDocumentProxy } = await import("unpdf");
        const { text } = await extractText(await getDocumentProxy(bytes), { mergePages: true });
        out = parseRateText(Array.isArray(text) ? text.join("\n") : text);
    } else if (ext === "json") {
        let j: any;
        try {
            j = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
            throw new HttpError(400, "That file is not valid JSON.");
        }
        const list: any[] = Array.isArray(j) ? j : Array.isArray(j?.rows) ? j.rows : Array.isArray(j?.rates) ? j.rates : [];
        out = parseTable(list);
        if (j?.currency === "AED" || j?.currency === "USD") out.currency = j.currency;
    } else if (["xlsx", "xls", "csv", "tsv"].includes(ext)) {
        const XLSX = await import("xlsx");
        const wb = XLSX.read(bytes, { type: "array" });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        out = parseTable(XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" }));
    } else throw new HttpError(400, "Upload a PDF, Excel (xlsx), CSV or JSON file.");

    // the same prefix listed twice: the last one wins
    const seen = new Map<string, MaqsamRateRow>();
    for (const r of out.rows) seen.set(`${r.type}:${r.prefix}`, r);
    out.rows = [...seen.values()];
    if (!out.rows.length) throw new HttpError(400, "No rates found. The sheet needs the columns Type, Country, Prefix and Rate.");
    if (out.rows.length > MAX_ROWS) throw new HttpError(400, `That sheet has ${out.rows.length} rows. The limit is ${MAX_ROWS}.`);
    if (out.rows.some((r) => r.rate < 0 || r.rate > 50)) throw new HttpError(400, "Some rates are negative or above 50 per minute. Check the Rate column.");
    return out;
}
