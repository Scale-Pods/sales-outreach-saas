/** Maqsam's calling rates (client + server safe): the rate card and the prefix lookup. */
export type MaqsamRateRow = { type: "Outbound" | "Inbound"; country: string; prefix: string; rate: number };
export type MaqsamRateCard = {
    /** what the rates are in; Maqsam's sheet does not say, so the developer sets it when uploading */
    currency: "USD" | "AED";
    unit: "per minute";
    source: string;
    updatedAt: string;
    rows: MaqsamRateRow[];
};

export const AED_PER_USD = 3.6725;

/** What Maqsam charges on top of its rate card, per minute in USD, for connecting the number to the voice agent. Maqsam keeps it. */
export const MAQSAM_CONNECT_USD = 0.02;

/** The most specific prefix wins: 971 for the UAE, 97150 would win over it if listed. */
export function lookupRate(card: MaqsamRateCard, phone: string, type: "Outbound" | "Inbound" = "Outbound"): MaqsamRateRow | null {
    const digits = String(phone ?? "").replace(/\D/g, "");
    let best: MaqsamRateRow | null = null;
    for (const r of card.rows) {
        if (r.type !== type || !digits.startsWith(r.prefix)) continue;
        if (!best || r.prefix.length > best.prefix.length) best = r;
    }
    return best;
}

/** dollars per minute, whatever the card is in */
export const rateUsd = (card: MaqsamRateCard, row: MaqsamRateRow) => (card.currency === "AED" ? row.rate / AED_PER_USD : row.rate);

/** One line per country: the cheapest and dearest prefix, for the rate table. */
export function byCountry(card: MaqsamRateCard, type: "Outbound" | "Inbound" = "Outbound") {
    const map = new Map<string, { country: string; prefixes: string[]; min: number; max: number; main: MaqsamRateRow }>();
    for (const r of card.rows.filter((x) => x.type === type)) {
        const c = map.get(r.country);
        if (!c) map.set(r.country, { country: r.country, prefixes: [r.prefix], min: r.rate, max: r.rate, main: r });
        else {
            c.prefixes.push(r.prefix);
            c.min = Math.min(c.min, r.rate);
            c.max = Math.max(c.max, r.rate);
            if (r.prefix.length < c.main.prefix.length) c.main = r;
        }
    }
    return [...map.values()].sort((a, b) => a.country.localeCompare(b.country));
}
