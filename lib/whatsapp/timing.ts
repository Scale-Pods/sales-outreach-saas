/**
 * Dates and times of a campaign: when it starts and ends, where its sending day begins, and steps that
 * go out on chosen days or at one moment instead of after a wait. Pure; the editor and the sender use
 * the same functions.
 */
import { makeZonedDate } from "@/lib/email/schedule-engine";
import { WEEK, inHours, meet, nextAllowed, overnight, type Day, type Hours } from "./country-hours";

const LOCAL = new Map<string, Intl.DateTimeFormat>();
/** "2026-12-28", the date on a clock. */
export function localDate(zone: string, at: Date): string {
    try {
        let f = LOCAL.get(zone);
        if (!f) LOCAL.set(zone, (f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" })));
        return f.format(at);
    } catch {
        return at.toISOString().slice(0, 10);
    }
}
export function addDays(date: string, n: number): string {
    return new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
/** The moment a clock shows this date and time. */
export function moment(date: string, time: string, zone: string): Date {
    const [y, m, d] = date.split("-").map(Number);
    return makeZonedDate(y, m, d, Number(time.slice(0, 2)), Number(time.slice(3, 5)), zone);
}
export const dayOfDate = (date: string): Day => WEEK[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];

/** When a campaign with this start date may first send. Overnight hours begin that evening, not the night before. */
export const startMoment = (date: string, zone: string, h: Pick<Hours, "start" | "end">) => moment(date, overnight(h) ? h.start : "00:00", zone);
/** When it has to be done: the end of that day's hours, which can be the next morning. */
export const endMoment = (date: string, zone: string, h: Pick<Hours, "start" | "end">) => moment(addDays(date, 1), overnight(h) ? h.end : "00:00", zone);

/** Where the current sending day began, for a daily limit: midnight, or the evening overnight hours began. */
export function sendingDayStart(zone: string, h: Pick<Hours, "start" | "end">, now: Date): Date {
    const today = localDate(zone, now);
    if (!overnight(h)) return moment(today, "00:00", zone);
    const evening = moment(today, h.start, zone);
    return now >= evening ? evening : moment(addDays(today, -1), h.start, zone);
}

/** A step's own timing, in the columns the email steps use. */
export type StepTiming = {
    schedule_mode?: "relative" | "window" | "exact" | null;
    delay_days?: number;
    delay_hours?: number;
    allowed_days?: string[] | null;
    window_start?: string | null;
    window_end?: string | null;
    exact_send_at?: string | null;
};
/** The days and hours a step keeps to, null when it only waits. */
export function stepHours(s: StepTiming): Hours | null {
    if (s.schedule_mode !== "window" || !s.window_start || !s.window_end) return null;
    const days = WEEK.filter((d) => !s.allowed_days?.length || s.allowed_days.includes(d));
    return { start: s.window_start.slice(0, 5), end: s.window_end.slice(0, 5), days };
}
/** When a step is due, for a lead who has just had the one before it. */
export function stepDueAt(s: StepTiming, from = Date.now()): string {
    if (s.schedule_mode === "exact" && s.exact_send_at) return new Date(Math.max(from, Date.parse(s.exact_send_at))).toISOString();
    return new Date(from + ((s.delay_days || 0) * 24 + (s.delay_hours || 0)) * 3600_000).toISOString();
}

/** Whether a message may go out now by these hours, and else the next moment it may. */
export function whenAllowed(input: { hours: Hours; step?: StepTiming | null; zones: string[]; start?: string | null; now: Date }): { now: boolean; next: Date | null } {
    const own = input.step ? stepHours(input.step) : null;
    // a step's hours that never meet the campaign's would wait for ever: the campaign's count then
    const all = own && meet(input.hours, own) ? [input.hours, own] : [input.hours];
    const from = Math.max(
        input.now.getTime(),
        ...(input.start ? input.zones.map((z) => startMoment(input.start!, z, input.hours).getTime()) : []),
        ...(input.step?.schedule_mode === "exact" && input.step.exact_send_at ? [Date.parse(input.step.exact_send_at)] : []),
    );
    if (from <= input.now.getTime() && inHours(all, input.zones, input.now)) return { now: true, next: input.now };
    return { now: false, next: nextAllowed(all, input.zones, new Date(from)) };
}

/** "Mon 28 Dec" */
export function dateText(date: string): string {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00Z`)).replace(",", "");
}
/** "Mon 28 Dec, 10 AM" on a clock */
export function momentText(at: Date | string, zone: string): string {
    const d = new Date(at);
    let time = "";
    try {
        time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "").replace(/\u202f/g, " ");
    } catch {
        return dateText(d.toISOString().slice(0, 10));
    }
    return `${dateText(localDate(zone, d))}, ${time}`;
}
