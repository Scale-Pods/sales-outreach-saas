/** When a campaign's incoming-call agent answers. Separate from the outbound calling schedule. Safe for the browser. */
export type InboundHours = {
    mode: "always" | "hours";
    days: string[];
    start: string;
    end: string;
    timezone: string;
    closedMessage: string;
};

export const CLOSED_MESSAGE = "Thanks for calling. We are closed right now. Please call again during our opening hours. Goodbye.";

export const defaultInboundHours = (timezone: string): InboundHours => ({ mode: "always", days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "18:00", timezone, closedMessage: CLOSED_MESSAGE });

/** Is the line open at this moment? An end earlier than the start means the window runs past midnight. */
export function isOpen(h: InboundHours, now = new Date()): boolean {
    if (h.mode === "always") return true;
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: h.timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const day = get("weekday").toLowerCase().slice(0, 3);
    const time = `${get("hour")}:${get("minute")}`;
    if (h.start < h.end) return h.days.includes(day) && time >= h.start && time < h.end;
    // overnight: after the start on a chosen day, or before the end on the morning after one
    const order = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    const yesterday = order[(order.indexOf(day) + 6) % 7];
    return (h.days.includes(day) && time >= h.start) || (h.days.includes(yesterday) && time < h.end);
}
