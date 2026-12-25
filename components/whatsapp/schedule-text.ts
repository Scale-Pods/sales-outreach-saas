/** A campaign's sending settings in plain words, the same in the editor, the list and the details. */
import { CAMPAIGN_TIME, WEEK, hoursFor, overnight, type CampaignSchedule, type Hours } from "@/lib/whatsapp/country-hours";
import { limitText, paceText } from "@/lib/whatsapp/pacing";
import { dateText, endMoment, momentText, startMoment, stepHours, whenAllowed, type StepTiming } from "@/lib/whatsapp/timing";
import { waitText } from "@/lib/whatsapp/flow";

export type Sends = { timezone: string; send_days: string[]; send_window_start: string; send_window_end: string; schedule?: CampaignSchedule | null };

export const clock = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};
const cap = (d: string) => d[0].toUpperCase() + d.slice(1);
/** "India Standard Time" rather than "Asia/Calcutta". */
export function zoneText(zone: string): string {
    try {
        return new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? zone;
    } catch {
        return zone;
    }
}
export function daysText(days: readonly string[]): string {
    const on = WEEK.filter((d) => days.includes(d));
    // the week may start on Sunday
    const round = ["sun", ...WEEK.slice(0, 6)] as const;
    const inRow = [WEEK, round].map((w) => w.filter((d) => days.includes(d))).find((x, i) => x.length > 2 && ([WEEK, round][i] as readonly string[]).join().includes(x.join()));
    return on.length === 7 ? "every day" : inRow ? `${cap(inRow[0])} to ${cap(inRow[inRow.length - 1])}` : on.map(cap).join(", ");
}
/** "10 AM to 7 PM, Mon to Fri" */
export const hoursText = (h: Hours) => `${clock(h.start)} to ${clock(h.end)}${overnight(h) ? " the next day" : ""}, ${daysText(h.days)}`;

export const campaignHours = (c: Sends): Hours => {
    const { start, end, days } = hoursFor(CAMPAIGN_TIME, c, null);
    return { start, end, days };
};
export const validHours = (h: Hours) => h.start !== h.end && h.days.length > 0;

/** The first moment it would send if it were started now, null when it never would. */
export function firstSend(c: Sends, now = new Date()): Date | null {
    const hours = campaignHours(c);
    if (!c.send_days.length || !validHours(hours)) return null;
    const at = whenAllowed({ hours, zones: [c.timezone], start: c.schedule?.start_date, now }).next;
    return at && c.schedule?.end_date && at >= endMoment(c.schedule.end_date, c.timezone, hours) ? null : at;
}
/** "Mon 28 Dec, 10 AM", or null when it can send this very minute. */
export function firstSendText(c: Sends, now = new Date()): string | null {
    const at = firstSend(c, now);
    return at && at > now ? momentText(at, c.timezone) : null;
}

/** Whether a running campaign waits for its first day, or is past its last. */
export function dateState(c: Sends, now = new Date()): string | null {
    const s = c.schedule;
    if (s?.end_date && now >= endMoment(s.end_date, c.timezone, campaignHours(c))) return `Ended ${dateText(s.end_date)}`;
    if (s?.start_date && now < startMoment(s.start_date, c.timezone, campaignHours(c))) return `Starts ${dateText(s.start_date)}`;
    return null;
}

/** Everything that differs from a plain campaign, one short phrase each. */
export function extraFacts(c: Sends): string[] {
    const s = c.schedule;
    return [
        s?.start_date ? `From ${dateText(s.start_date)}` : "",
        s?.end_date ? `Until ${dateText(s.end_date)}` : "",
        s?.pace && s.pace.mode !== "fast" ? paceText(s.pace, s.limit, campaignHours(c)) : "",
        s?.limit ? limitText(s.limit) : "",
    ].filter(Boolean);
}

/** When a later step goes out: "After 2 days", "After 1 day, 10 AM to 1 PM, Tue, Thu", "On Mon 28 Dec, 10 AM". */
export function stepWhen(s: StepTiming, zone: string): string {
    if (s.schedule_mode === "exact") return s.exact_send_at ? `On ${momentText(s.exact_send_at, zone)}` : "On a date to pick";
    const wait = waitText({ delay_days: s.delay_days ?? 0, delay_hours: s.delay_hours ?? 0 });
    const own = stepHours(s);
    const after = wait === "Right away" ? wait : `After ${wait}`;
    return own ? `${after}, ${hoursText(own)}` : after;
}
