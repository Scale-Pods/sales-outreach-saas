/**
 * A "month" of allowance starts on the day of the month the account was created, not on the 1st: an account
 * made on the 30th renews on the 30th (the last day of a shorter month). Returns the start of the current
 * period and when the next one begins.
 */
export function billingPeriod(createdAt: string | Date | null | undefined, now = new Date()): { start: Date; next: Date } {
    const c = createdAt ? new Date(createdAt) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const base = Number.isNaN(c.getTime()) ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) : c;
    const at = (year: number, month: number) => {
        const y = year + Math.floor(month / 12);
        const m = ((month % 12) + 12) % 12;
        const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
        return new Date(Date.UTC(y, m, Math.min(base.getUTCDate(), last), base.getUTCHours(), base.getUTCMinutes(), base.getUTCSeconds()));
    };
    let start = at(now.getUTCFullYear(), now.getUTCMonth());
    if (start > now) start = at(now.getUTCFullYear(), now.getUTCMonth() - 1);
    const next = at(start.getUTCFullYear(), start.getUTCMonth() + 1);
    return { start: base > start ? base : start, next };
}
