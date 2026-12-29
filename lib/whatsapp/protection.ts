/**
 * How much a number may send, the way Meta counts it. No server or browser code, so both sides and the
 * tests use it.
 *
 * Since 7 October 2025 Meta's daily limit belongs to the business portfolio, not to one number: all of a
 * business's numbers share it, and it counts the different people written to first in any 24 hours
 * (developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits).
 */

/** Business-initiated conversations Meta allows per 24 hours, from the messaging tier. */
export function dailyLimitForTier(tier: string | null | undefined): number {
    const t = String(tier || "").toUpperCase();
    if (t.includes("UNLIMITED")) return 100_000;
    const m = t.match(/(\d+)\s*(K)?/);
    if (!m) return 250;
    return Number(m[1]) * (m[2] ? 1000 : 1);
}

export type PortfolioNumber = {
    id: string;
    business_id?: string | null;
    waba_id?: string | null;
    messaging_limit_tier?: string | null;
    payment?: Record<string, unknown> | null;
};

/** The business portfolio a number belongs to, as far as it is known. */
export function portfolioId(n: PortfolioNumber): string | null {
    const fromPayment = n.payment && typeof n.payment.business_id === "string" ? n.payment.business_id : null;
    return n.business_id || fromPayment || null;
}

/**
 * The numbers that share a limit with this one. A number whose portfolio isn't known is taken to share
 * with the other numbers of its WhatsApp Business account, and with every other unknown one: counting
 * too many together only sends less.
 */
export function sharingLimit<T extends PortfolioNumber>(conn: T, all: T[]): T[] {
    const mine = portfolioId(conn);
    const same = all.filter((n) => {
        if (n.id === conn.id || (conn.waba_id && n.waba_id === conn.waba_id)) return true;
        const theirs = portfolioId(n);
        return !mine || !theirs || mine === theirs;
    });
    return same.some((n) => n.id === conn.id) ? same : [conn, ...same];
}

/** The portfolio's limit: its numbers report the same tier, so the highest one read is the current one. */
export function sharedLimit(numbers: PortfolioNumber[]): number {
    const known = numbers.filter((n) => n.messaging_limit_tier);
    return known.length ? Math.max(...known.map((n) => dailyLimitForTier(n.messaging_limit_tier))) : 250;
}

export type Rating = "good" | "medium" | "low" | "unknown";

/** Meta's quality rating of a number: GREEN, YELLOW or RED. */
export function ratingOf(quality: string | null | undefined): Rating {
    const q = String(quality || "").toUpperCase();
    return q === "GREEN" ? "good" : q === "YELLOW" ? "medium" : q === "RED" ? "low" : "unknown";
}

/**
 * What a number may still send today, with the rating taken into account: nothing on a low rating,
 * half of the limit on a medium one. `used` is how many different people were already written to.
 */
export function roomLeft(input: { limit: number; used: number; rating: Rating; protect: boolean }): { left: number; why: "low_rating" | "daily_limit" | null } {
    if (input.protect && input.rating === "low") return { left: 0, why: "low_rating" };
    const cap = input.protect && input.rating === "medium" ? Math.floor(input.limit / 2) : input.limit;
    const left = Math.max(0, cap - input.used);
    return { left, why: left > 0 ? null : "daily_limit" };
}
