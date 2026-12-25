/**
 * How fast a campaign's messages go out: the wait between two messages and the most in a day or an
 * hour. Pure, so the editor's numbers are worked out by the same rules the sender follows.
 *
 * The sender runs once a minute, so waits are in whole minutes.
 */
import type { Hours } from "./country-hours";

export type Pace =
    /** no wait: as many as WhatsApp allows */
    | { mode: "fast" }
    /** a different wait each time, between two numbers of minutes */
    | { mode: "random"; min: number; max: number }
    /** the same wait each time, in minutes */
    | { mode: "fixed"; every: number }
    /** the limit's messages evenly over the sending hours, a little uneven so it looks natural */
    | { mode: "spread" };
export type Limit = {
    max: number;
    per: "day" | "hour";
    /** what uses the limit up: every message sent, or only the ones that arrived */
    count: "sent" | "delivered";
};
export const FAST: Pace = { mode: "fast" };
export const NATURAL: Pace = { mode: "random", min: 1, max: 3 };
export const DEFAULT_LIMIT: Limit = { max: 50, per: "day", count: "sent" };
export const MAX_GAP = 720;
export const MAX_LIMIT = 100_000;

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** How long the sending hours are, past midnight included. */
export const windowMinutes = (h: Pick<Hours, "start" | "end">) => (minutes(h.end) - minutes(h.start) + 1440) % 1440;

/** The usual wait between two messages in minutes, 0 when there is none. */
export function usualGap(pace: Pace, limit: Limit | null | undefined, window: number): number {
    if (pace.mode === "random") return (pace.min + pace.max) / 2;
    if (pace.mode === "fixed") return pace.every;
    if (pace.mode === "spread" && limit) return limit.per === "hour" ? 60 / limit.max : window / limit.max;
    return 0;
}

/** 0 to 1, always the same for the same text: a wait doesn't change while it is being waited for. */
export function chance(seed: string): number {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The wait after one message, picked by that message. */
export function gapAfter(pace: Pace, limit: Limit | null | undefined, window: number, seed: string): number {
    if (pace.mode === "random") return pace.min + chance(seed) * (pace.max - pace.min);
    const usual = usualGap(pace, limit, window);
    return pace.mode === "spread" ? usual * (0.7 + 0.6 * chance(seed)) : usual;
}

/** How many messages may go out in this minute: 0 while waiting, Infinity with no wait. */
export function turn(input: { pace: Pace; limit?: Limit | null; window: number; last: string | null; campaignId: string; now: Date }): number {
    const usual = usualGap(input.pace, input.limit, input.window);
    if (usual <= 0) return Infinity;
    // less than a minute apart: several go in the same minute
    const count = usual < 1 ? Math.max(1, Math.round(1 / usual)) : 1;
    if (!input.last) return count;
    const gap = gapAfter(input.pace, input.limit, input.window, `${input.campaignId}|${input.last}`);
    // to the nearest minute, or every wait would come out half a minute long
    return input.now.getTime() - Date.parse(input.last) >= gap * 60_000 - 30_000 ? count : 0;
}

export type Forecast = {
    /** messages on a full sending day, null when only WhatsApp's own limit counts */
    perDay: number | null;
    /** usual minutes between two messages */
    every: number;
    /** the wait is so long that the limit is never reached */
    limitUnreached: boolean;
};
export function forecast(pace: Pace, limit: Limit | null | undefined, hours: Pick<Hours, "start" | "end">): Forecast {
    const window = windowMinutes(hours);
    const every = usualGap(pace, limit, window);
    const byPace = every > 0 ? Math.max(1, Math.floor(window / every + 1e-6)) : Infinity;
    const byLimit = !limit ? Infinity : limit.per === "day" ? limit.max : Math.max(limit.max, Math.floor((limit.max * window) / 60));
    const perDay = Math.min(byPace, byLimit);
    return { perDay: Number.isFinite(perDay) ? perDay : null, every, limitUnreached: Boolean(limit) && pace.mode !== "spread" && byPace < byLimit };
}

/** How long until everyone has had one message: "10 minutes", "3 hours", "4 sending days". */
export function roundText(people: number, f: Forecast): string | null {
    if (!people) return null;
    if (f.perDay !== null && people > f.perDay) return `${Math.ceil(people / f.perDay).toLocaleString()} sending days`;
    // without a wait it depends on how fast WhatsApp takes them
    if (f.every <= 0) return people <= 100 ? "a few minutes" : null;
    const m = Math.max(1, Math.round((people - 1) * f.every));
    if (m < 90) return m === 1 ? "a minute" : `${m} minutes`;
    const h = Math.round(m / 60);
    return h === 1 ? "an hour" : `${h} hours`;
}

/** "Every 1 to 3 minutes", for the flow and the campaign list. */
export function paceText(pace: Pace | undefined, limit: Limit | null | undefined, hours: Pick<Hours, "start" | "end">): string {
    const p = pace ?? FAST;
    if (p.mode === "fast") return "No wait between messages";
    if (p.mode === "random") return p.min === p.max ? everyText(p.min) : `Every ${p.min} to ${p.max} minutes`;
    return everyText(usualGap(p, limit, windowMinutes(hours)), p.mode === "spread");
}
function everyText(gap: number, about = false): string {
    if (gap < 1) return `About ${Math.round(1 / Math.max(gap, 0.001)).toLocaleString()} a minute`;
    const n = Math.round(gap);
    return `${about ? "About every" : "Every"} ${n === 1 ? "minute" : `${n} minutes`}`;
}
export const limitText = (l: Limit) => `Up to ${l.max.toLocaleString()} ${l.count === "delivered" ? "delivered" : "sent"} ${l.per === "day" ? "a day" : "an hour"}`;
