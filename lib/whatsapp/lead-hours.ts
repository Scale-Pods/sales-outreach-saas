/**
 * Where a lead is, for sending on their own clock: their country and time zone from their data, else
 * from the country of their number. The same reading the email campaigns use, plus every country a
 * phone number can name.
 */
import { resolveLeadTimezone, normalizeCountry } from "@/lib/email/lead-timezone";
import { readPhone } from "@/lib/leads/phone";
import { hoursFor, type CampaignSchedule, type Hours } from "./country-hours";
import { whenAllowed, type StepTiming } from "./timing";

export type LeadPlace = {
    /** ISO code, null when nothing says */
    country: string | null;
    /** one zone when it is known, the outer ones of the country when only the country is */
    zones: string[];
};

/** Countries too wide for one clock: their most populous zone first, then the one furthest from it. */
const WIDE: Record<string, string[]> = {
    US: ["America/New_York", "America/Los_Angeles"],
    CA: ["America/Toronto", "America/Vancouver"],
    AU: ["Australia/Sydney", "Australia/Perth"],
    BR: ["America/Sao_Paulo", "America/Manaus"],
    MX: ["America/Mexico_City", "America/Tijuana"],
    RU: ["Europe/Moscow", "Asia/Vladivostok"],
    ID: ["Asia/Jakarta", "Asia/Jayapura"],
};

const zonesOf = new Map<string, string[]>();
/** A country's zones, from the runtime's own list for the ones the lead data rules don't know. */
function countryZones(iso: string): string[] {
    if (WIDE[iso]) return WIDE[iso];
    const hit = zonesOf.get(iso);
    if (hit) return hit;
    let zones: string[] = [];
    const known = resolveLeadTimezone({ country: iso });
    if (known) zones = [known.timezone];
    else {
        try {
            const l = new Intl.Locale(`und-${iso}`) as Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] };
            zones = (l.getTimeZones?.() ?? l.timeZones ?? []).slice(0, 4);
        } catch {
            /* not a country the runtime knows: the campaign's own time zone is used */
        }
    }
    zonesOf.set(iso, zones);
    return zones;
}

export function leadPlace(lead: Record<string, any>): LeadPlace {
    const tz = resolveLeadTimezone(lead);
    const read = lead.phone_e164 ? readPhone(lead.phone_e164) : null;
    const country = normalizeCountry(lead.country) ?? tz?.country ?? (read?.ok ? read.country : null);
    // a zone that only stands for the country says little in a country with several
    const exact = tz && !(["country", "phone"].includes(tz.source) && country && WIDE[country]);
    if (exact) return { country, zones: [tz.timezone] };
    return { country, zones: country ? countryZones(country) : [] };
}

type Campaign = { timezone?: string | null; send_days?: string[] | null; send_window_start?: string | null; send_window_end?: string | null };

/**
 * Decides for many leads of one campaign at one moment, working each kind of place out only once: is it
 * time for this lead's step, and else when. Without local time every lead is on the campaign's clock.
 */
export function leadClock(schedule: CampaignSchedule, campaign: Campaign, now: Date) {
    const seen = new Map<string, { hours: Hours; now: boolean; next: Date | null }>();
    return (lead: Record<string, any>, step?: (StepTiming & { step_order?: number }) | null) => {
        const place: LeadPlace = schedule.lead_time ? leadPlace(lead) : { country: null, zones: [] };
        const zones = place.zones.length ? place.zones : [campaign.timezone || "UTC"];
        const key = `${place.country}|${zones.join()}|${step?.step_order ?? ""}`;
        let hit = seen.get(key);
        if (!hit) {
            const hours = hoursFor(schedule, campaign, place.country);
            hit = { hours, ...whenAllowed({ hours, step, zones, start: schedule.start_date, now }) };
            seen.set(key, hit);
        }
        return { ...place, zones, ...hit };
    };
}
