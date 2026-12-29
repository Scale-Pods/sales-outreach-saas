import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { byCountry, getRateCard, lookupRate } from "@/lib/voice/maqsam/rates";

/**
 * What Maqsam charges per minute, for customers: one line per country (cheapest and dearest prefix),
 * or ?phone=+9715… for the rate that applies to one number.
 */
export const GET = handle(async (req) => {
    await requireRealWorkspace();
    const card = await getRateCard();
    const phone = new URL(req.url).searchParams.get("phone");
    const meta = { currency: card.currency, unit: card.unit, source: card.source, updatedAt: card.updatedAt };
    if (phone) return { ...meta, match: lookupRate(card, phone) };
    return { ...meta, countries: byCountry(card).map((c) => ({ country: c.country, prefix: c.main.prefix, rate: c.main.rate, min: c.min, max: c.max, prefixes: c.prefixes.length })) };
});
