import { HttpError, handle } from "@/lib/platform/api";
import { requirePlatformAdmin } from "@/lib/admin/server";
import { getRateCard, parseRateFile, resetRateCard, saveRateCard, type MaqsamRateCard, type MaqsamRateRow } from "@/lib/voice/maqsam/rates";

/**
 * Developer portal: the Maqsam rate card shown to customers and used to estimate what their calls cost.
 *   GET            → the current card
 *   POST (file)    → read an uploaded sheet (pdf, xlsx, csv, json) and return what it holds, without saving
 *   PUT { rows, currency, source } → save a card (what POST returned, after the team checked it)
 *   DELETE         → go back to the sheet that is built in
 */
export const GET = handle(async () => {
    await requirePlatformAdmin();
    return { card: await getRateCard() };
});

export const POST = handle(async (req) => {
    await requirePlatformAdmin();
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Choose a file.");
    if (file.size > 8 * 1024 * 1024) throw new HttpError(400, "That file is over 8 MB.");
    const r = await parseRateFile(file.name, new Uint8Array(await file.arrayBuffer()));
    return { name: file.name, rows: r.rows, skipped: r.skipped.slice(0, 20), skippedCount: r.skipped.length, currency: r.currency ?? null };
});

export const PUT = handle(async (req) => {
    const admin = await requirePlatformAdmin();
    const b = (await req.json().catch(() => ({}))) as { rows?: MaqsamRateRow[]; currency?: string; source?: string };
    const rows = (Array.isArray(b.rows) ? b.rows : []).filter((r) => r && /^\d{1,9}$/.test(String(r.prefix)) && Number.isFinite(Number(r.rate)) && Number(r.rate) >= 0 && Number(r.rate) <= 50);
    if (!rows.length) throw new HttpError(400, "There are no valid rates to save.");
    if (rows.length > 6000) throw new HttpError(400, "Too many rows (6,000 at most).");
    const card: MaqsamRateCard = {
        currency: b.currency === "AED" ? "AED" : "USD",
        unit: "per minute",
        source: String(b.source || "Uploaded sheet").slice(0, 120),
        updatedAt: new Date().toISOString(),
        rows: rows.map((r) => ({ type: r.type === "Inbound" ? "Inbound" : "Outbound", country: String(r.country || "Unspecified").slice(0, 80), prefix: String(r.prefix), rate: Number(r.rate) })),
    };
    await saveRateCard(card, admin.email);
    return { ok: true, count: card.rows.length };
});

export const DELETE = handle(async () => {
    await requirePlatformAdmin();
    await resetRateCard();
    return { ok: true };
});
