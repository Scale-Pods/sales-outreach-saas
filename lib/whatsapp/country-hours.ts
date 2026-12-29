/**
 * When a campaign may message a lead, by the lead's own clock and country. Pure and small, so the
 * editor shows exactly the hours the sender uses.
 *
 * With "each lead's local time" on, the campaign's days and hours are read on the lead's clock. Where
 * a country limits when marketing messages may arrive, the campaign's hours are narrowed to that, and
 * a person can set their own hours for any country, which then count as they are. The suggested limits
 * are starting points, not legal advice.
 */
import type { Limit, Pace } from "./pacing";

export const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof WEEK)[number];
/** An end before the start runs past midnight; the day is the one the hours begin on. */
export type Hours = { start: string; end: string; days: Day[] };
export const overnight = (h: Pick<Hours, "start" | "end">) => h.start > h.end;
export type CampaignSchedule = {
    /** use each lead's local time instead of the campaign's time zone */
    lead_time: boolean;
    /** hours a person set for a country (ISO code) */
    countries: Record<string, Hours>;
    /** first and last day it may send ("2026-12-28"), on the clock the hours are read on */
    start_date?: string | null;
    end_date?: string | null;
    /** the wait between two messages; absent means none, as campaigns from before had */
    pace?: Pace;
    /** the most it may send, on top of WhatsApp's own limit for the number */
    limit?: Limit | null;
};
export const CAMPAIGN_TIME: CampaignSchedule = { lead_time: false, countries: {} };
export const LEAD_TIME: CampaignSchedule = { lead_time: true, countries: {} };

/** Hours marketing messages may arrive, where a country (or common practice there) limits them. */
export const COUNTRY_LIMITS: Record<string, { start: string; end: string; why: string }> = {
    US: { start: "08:00", end: "21:00", why: "US rules allow marketing messages from 8 AM to 9 PM the person's time" },
    IN: { start: "10:00", end: "21:00", why: "India's rules for promotional messages keep them to daytime, 10 AM to 9 PM to be safe" },
    AE: { start: "09:00", end: "18:00", why: "UAE marketing rules allow 9 AM to 6 PM" },
};
/** Where the working week is Sunday to Thursday. */
const SUNDAY_WEEK = new Set(["SA", "QA", "KW", "BH", "OM", "EG", "JO", "IL", "BD", "IQ", "LY", "YE", "SD", "DZ"]);

export const ISO_COUNTRIES =
    "AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GF GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VC VE VG VI VN VU WS XK YE YT ZA ZM ZW".split(" ");
let names: Intl.DisplayNames | null = null;
export function countryName(iso: string): string {
    try {
        return (names ??= new Intl.DisplayNames(["en"], { type: "region" })).of(iso) ?? iso;
    } catch {
        return iso;
    }
}

type CampaignHours = { send_days?: string[] | null; send_window_start?: string | null; send_window_end?: string | null };
const later = (a: string, b: string) => (a > b ? a : b);
const earlier = (a: string, b: string) => (a < b ? a : b);

/** Hours inside what a country allows. With nothing in common, the country's own hours are used. */
function narrow(h: Hours, limit: { start: string; end: string }): Hours {
    if (!overnight(h)) {
        const start = later(h.start, limit.start);
        const end = earlier(h.end, limit.end);
        return start < end ? { ...h, start, end } : { ...h, start: limit.start, end: limit.end };
    }
    // past midnight there are two pieces, the evening and the next morning: the longer one is kept
    const evening = { start: later(h.start, limit.start), end: limit.end, days: h.days };
    const morning = { start: limit.start, end: earlier(h.end, limit.end), days: WEEK.filter((d) => h.days.includes(before(d))) };
    const long = (x: Hours) => (x.start < x.end ? Number(x.end.slice(0, 2)) * 60 + Number(x.end.slice(3)) - Number(x.start.slice(0, 2)) * 60 - Number(x.start.slice(3)) : 0);
    if (!long(evening) && !long(morning)) return { ...h, start: limit.start, end: limit.end };
    return long(evening) >= long(morning) ? evening : morning;
}

/** The days and hours for leads in a country, on their own clock. */
export function hoursFor(schedule: CampaignSchedule, campaign: CampaignHours, country: string | null): Hours & { from: "yours" | "country" | "campaign" } {
    const own = country ? schedule.countries[country] : undefined;
    if (own) return { ...own, from: "yours" };
    const chosen = WEEK.filter((d) => !campaign.send_days?.length || campaign.send_days.some((x) => x.slice(0, 3).toLowerCase() === d));
    const start = (campaign.send_window_start || "00:00").slice(0, 5);
    const end = (campaign.send_window_end || "23:59").slice(0, 5);
    // a Monday to Friday campaign means the working days, whichever those are there
    const shifted = Boolean(country && SUNDAY_WEEK.has(country) && chosen.join() === "mon,tue,wed,thu,fri");
    const days: Day[] = shifted ? ["mon", "tue", "wed", "thu", "sun"] : [...chosen];
    const limit = country ? COUNTRY_LIMITS[country] : undefined;
    if (!limit) return { start, end, days, from: shifted ? "country" : "campaign" };
    const hours = narrow({ start, end, days }, limit);
    return { ...hours, from: shifted || hours.start !== start || hours.end !== end ? "country" : "campaign" };
}

const clocks = new Map<string, Intl.DateTimeFormat>();
/** Day and time on a clock, or null for a zone that doesn't exist. */
export function localTime(zone: string, at: Date): { day: Day; time: string } | null {
    try {
        let f = clocks.get(zone);
        if (!f) clocks.set(zone, (f = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })));
        const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
        return { day: p.weekday.slice(0, 3).toLowerCase() as Day, time: `${p.hour}:${p.minute}` };
    } catch {
        return null;
    }
}

const before = (d: Day): Day => WEEK[(WEEK.indexOf(d) + 6) % 7];
/** Whether hours are open at a day and time on their own clock. */
function open(h: Hours, day: Day, time: string): boolean {
    if (!overnight(h)) return h.days.includes(day) && time >= h.start && time < h.end;
    return (time >= h.start && h.days.includes(day)) || (time < h.end && h.days.includes(before(day)));
}
const asList = (h: Hours | Hours[]) => (Array.isArray(h) ? h : [h]);

/** With several sets of hours, all of them have to be open. */
export function inHours(h: Hours | Hours[], zones: string[], at: Date): boolean {
    return zones.every((z) => {
        const l = localTime(z, at);
        return !l || asList(h).every((x) => open(x, l.day, l.time));
    });
}

/** Whether two sets of hours are ever open together. */
export function meet(a: Hours, b: Hours): boolean {
    for (const d of WEEK)
        for (let m = 0; m < 1440; m += 5) {
            const t = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
            if (open(a, d, t) && open(b, d, t)) return true;
        }
    return false;
}

const STEP = 5 * 60_000;
/**
 * The first moment from `at` on that is inside the hours on every one of the zones, null when there is
 * none in the next eight days. More than one zone means the lead's own isn't known (a US number with no
 * state), so the message waits until it is allowed from coast to coast; if no hour is, the first zone
 * decides.
 */
export function nextAllowed(h: Hours | Hours[], zones: string[], at: Date): Date | null {
    if (inHours(h, zones, at)) return at;
    if (asList(h).some((x) => !x.days.length || x.start === x.end)) return null;
    const first = Math.ceil(at.getTime() / STEP) * STEP;
    for (const z of zones.length > 1 ? [zones, zones.slice(0, 1)] : [zones]) {
        for (let t = first; t < first + 8 * 86_400_000; t += STEP) {
            const d = new Date(t);
            if (inHours(h, z, d)) return d;
        }
    }
    return null;
}
