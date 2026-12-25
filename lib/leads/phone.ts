/**
 * Reads phone numbers the way people really store them in spreadsheets and turns them into E.164
 * ("+919876543210"). Used by both lead importers, in the browser (review before import) and on the
 * server, so what the review shows is what gets saved.
 *
 * Country rules come from libphonenumber (Google's numbering data): lengths, area codes, trunk zeros
 * and which numbers are mobiles. This file only cleans what spreadsheets, exports and chat apps add
 * around a number, and decides which country a number without a "+" belongs to.
 */
import {
    getCountries,
    getCountryCallingCode,
    getExampleNumber,
    isSupportedCountry,
    parsePhoneNumberFromString,
    type CountryCode,
    type PhoneNumber,
} from "libphonenumber-js/max";
import examples from "libphonenumber-js/examples.mobile.json";
import { normalizeCountry } from "@/lib/email/lead-timezone";

export type PhoneRead =
    | {
          ok: true;
          e164: string;
          /** ISO country, when the number belongs to one */
          country: string | null;
          /** no country code in the cell: the lead's or the file's country was used */
          assumedCountry: boolean;
          /** set when a person should look at it: an unusual number, or a landline */
          note: string | null;
          /** more numbers found in the same cell, in order */
          extras: string[];
      }
    | { ok: false; reason: string };

/* ───────────── countries ───────────── */

/** The main country of a calling code shared by several ("1" is the US, "44" the UK, "7" Russia). */
const MAIN: Record<string, CountryCode> = { "1": "US", "7": "RU", "39": "IT", "44": "GB", "47": "NO", "61": "AU", "212": "MA", "262": "RE", "290": "SH", "358": "FI", "590": "GP", "599": "CW" };
let byCode: Map<string, CountryCode> | null = null;
function countryOfCode(code: string): CountryCode | null {
    if (!byCode) {
        byCode = new Map();
        for (const c of getCountries()) {
            const cc = getCountryCallingCode(c);
            if (!byCode.has(cc)) byCode.set(cc, MAIN[cc] ?? c);
        }
    }
    return byCode.get(code) ?? null;
}

/** How many digits a mobile number has in a country, after the country code. */
const mobileLength = (c: CountryCode | null): number => (c ? (getExampleNumber(c, examples)?.nationalNumber.length ?? 0) : 0);
const countryName = (c: CountryCode): string => {
    try {
        return new Intl.DisplayNames(["en"], { type: "region" }).of(c) ?? c;
    } catch {
        return c;
    }
};

let byName: Map<string, CountryCode> | null = null;
function countryOfName(name: string): CountryCode | null {
    if (!byName) {
        byName = new Map();
        try {
            const names = new Intl.DisplayNames(["en"], { type: "region" });
            for (const c of getCountries()) byName.set(String(names.of(c)).toLowerCase(), c);
        } catch {
            /* no country names in this runtime: codes and common names still work */
        }
    }
    return byName.get(name.trim().toLowerCase()) ?? null;
}

/** "IN", "India", "+91", "91", "91.0", "0091", "India (+91)" → "IN". Null when it isn't a country. */
export function toCountry(value: unknown): CountryCode | null {
    const text = asciiDigits(String(value ?? "")).trim();
    if (!text) return null;
    const digits = /^\(?\s*(?:\+|00)?\s*(\d{1,3})(?:\.0+)?\s*\)?$/.exec(text)?.[1] ?? /\+\s*(\d{1,3})\b/.exec(text)?.[1];
    if (digits) return countryOfCode(digits);
    const upper = text.toUpperCase();
    if (isSupportedCountry(upper)) return upper;
    const name = text.replace(/\(.*?\)/g, "").trim();
    const known = normalizeCountry(name);
    return (known && isSupportedCountry(known) ? known : null) ?? countryOfName(name);
}

export type CountryOption = { iso: string; name: string; code: string };
/** Every country with its calling code, by name, for a picker. */
export function countryOptions(): CountryOption[] {
    let names: Intl.DisplayNames | null = null;
    try {
        names = new Intl.DisplayNames(["en"], { type: "region" });
    } catch {
        /* falls back to the ISO code */
    }
    return getCountries()
        .map((iso) => ({ iso, name: names?.of(iso) ?? iso, code: getCountryCallingCode(iso) }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/* ───────────── cleaning ───────────── */

/** Arabic, Persian, Devanagari, Bengali and full-width digits as 0-9. */
function asciiDigits(s: string): string {
    return s
        .normalize("NFKC")
        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
        .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
        .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));
}

const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** Invisible marks (added when a number is copied from WhatsApp or a contact card) and odd spaces out. */
export function visibleText(raw: unknown): string {
    return String(raw ?? "")
        .replace(INVISIBLE, "")
        .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ")
        .trim();
}

function tidyCell(raw: unknown): string {
    return asciiDigits(visibleText(raw))
        .replace(/[\u2010-\u2015\u2212\u2043\ufe58\ufe63\uff0d]/g, "-")
        .replace(/^=\s*"(.*)"$/, "$1") // ="+91…", how some exports keep Excel from changing a number
        .replace(/^['"`‘’“”]+|['"`‘’“”]+$/g, "")
        .trim();
}

/** 9.1987654321E+11 written out, "short" when Excel has already dropped digits, null when it isn't one. */
function fromScientific(s: string): string | "short" | null {
    const m = /^\+?(\d)(?:[.,](\d+))?E\+?(\d{1,2})$/i.exec(s.replace(/\s/g, ""));
    if (!m) return null;
    const [, lead, frac = "", exp] = m;
    const n = Number(exp);
    // the last digits can be real zeros, but far more often they are the ones Excel cut off
    return frac.length >= n ? lead + frac.slice(0, n) : "short";
}

/* ───────────── reading one number ───────────── */

type Found = { number: PhoneNumber; assumed: boolean; sure: boolean };

const parse = (text: string, country?: CountryCode): PhoneNumber | null => {
    try {
        return parsePhoneNumberFromString(text, country ? { defaultCountry: country, extract: false } : { extract: false }) ?? null;
    } catch {
        return null;
    }
};

function readOne(text: string, country: CountryCode | null): Found | null {
    const plus = text.lastIndexOf("+");
    const all = text.replace(/\D/g, "");
    if (!all) return null;

    const tries: { number: PhoneNumber | null; assumed: boolean }[] = [];
    const add = (t: string, c: CountryCode | null, assumed: boolean) => tries.push({ number: parse(t, c ?? undefined), assumed });

    if (plus >= 0) {
        add(`+${text.slice(plus).replace(/\D/g, "")}`, null, false); // "+91 +91 98…" keeps the last one
        add(`+${all}`, null, false);
        // "+91 91 98765 43210": the country code typed twice. Only for real codes of two digits or more,
        // or "+44 7911…" with a digit missing would lose its first 4 and reach someone in Norway
        for (const len of [2, 3]) if (all.slice(0, len) === all.slice(len, len * 2) && countryOfCode(all.slice(0, len))) add(`+${all.slice(len)}`, null, false);
        if (all.startsWith("521") && all.length === 13) add(`+52${all.slice(3)}`, null, false); // Mexico's old mobile prefix
        // A plus with digits that fit no country is refused, never re-read as a home number: "+61 41257666"
        // is an Australian number with a digit missing, not an Indian one.
    } else {
        if (all.startsWith("00")) add(`+${all.replace(/^0+/, "")}`, null, false);
        if (country) {
            const code = getCountryCallingCode(country);
            const own = parse(all, country);
            tries.push({ number: own, assumed: !(own && all.replace(/^0+/, "").startsWith(code) && all.replace(/^0+/, "").length > own.nationalNumber.length) });
            if (all.startsWith(code + code)) add(`+${all.slice(code.length)}`, null, false);
        }
        if (all.length >= 10) add(`+${all}`, null, false); // the country code without its plus
        if (all.startsWith("011")) add(`+${all.slice(3)}`, null, false); // dialled from the US
    }
    const valid = tries.find((t) => t.number?.isValid());
    if (valid) return { number: valid.number!, assumed: valid.assumed, sure: true };

    // its country code is written out and it is as long as that country's mobiles, but we don't know
    // that number range (a new one, perhaps)
    const fits = (n: PhoneNumber | null) => Boolean(n && n.nationalNumber.length === mobileLength(countryOfCode(n.countryCallingCode)));
    const possible = plus >= 0 ? tries.find((t) => !t.assumed && fits(t.number)) : null;
    return possible ? { number: possible.number!, assumed: false, sure: false } : null;
}

/** A made-up number: all the same digit, or 12345… */
const isPlaceholder = (national: string) => /^(\d)\1+$/.test(national) || "01234567890123".includes(national);

const LANDLINE = new Set(["FIXED_LINE", "TOLL_FREE", "PREMIUM_RATE", "SHARED_COST", "UAN", "VOICEMAIL", "PAGER"]);

function whyNot(text: string, home: CountryCode | null): string {
    const digits = text.replace(/\D/g, "");
    if (!digits) return "Not a phone number";
    if (isPlaceholder(digits) && digits.length > 5) return "Looks like a made-up number";
    if (digits.length < 7) return "Too short";
    if (digits.length > 15) return "Too long";
    const n = text.includes("+") ? parse(`+${digits}`) : home ? parse(digits, home) : null;
    if (!n) return !home && !text.includes("+") ? "Missing country code" : "Not a valid number";
    const country = countryOfCode(n.countryCallingCode);
    const want = mobileLength(country);
    const have = n.nationalNumber.length;
    return country && want && want !== have ? `${have} digits, but ${countryName(country)} uses ${want}` : "Not a valid number";
}

/** Splits a cell that holds several numbers; a single number, however punctuated, comes back whole. */
function splitCell(text: string, country: CountryCode | null): string[] {
    if (/^\d{1,3}(?:,\d{2,3})+$/.test(text)) return [text.replace(/,/g, "")]; // 9,876,543,210
    // "+91 98… +91 91…" and "98… +1 415…"
    const plus = text.split(/(?=\+)/).map((p) => p.replace(/[\s\/,;|&\-]+$/, "").trim()).filter((p) => p.replace(/\D/g, "").length >= 8);
    if (plus.length > 1) return plus;
    const parts = text
        .split(/[\/,;|\n&]+|\s+(?:or|and)\s+/i)
        .map((p) => p.trim())
        .filter((p) => p.replace(/\D/g, "").length >= 7);
    if (parts.length > 1) return parts;
    // "9876543210/11": the short end is another line, not part of the number
    if (parts.length === 1 && readOne(parts[0], country)?.sure) return parts;
    // "9876543210 9876543211" or "9876543210 - 9876543211"
    const blocks = text.split(/\s+-\s+|\s+/).filter(Boolean);
    if (blocks.length > 1 && blocks.every((b) => b.replace(/\D/g, "").length >= 9)) return blocks;
    // "98765 43210 91234 56789": exactly two mobiles of the home country
    const all = text.replace(/\D/g, "");
    const len = mobileLength(country);
    if (len && all.length === len * 2 && [all.slice(0, len), all.slice(len)].every((p) => readOne(p, country)?.sure)) return [all.slice(0, len), all.slice(len)];
    return [text];
}

/**
 * Reads a cell. `country` is where numbers without a country code are from (an ISO code, a name or a
 * calling code); without it such numbers are refused rather than guessed.
 */
export function readPhone(raw: unknown, country?: unknown): PhoneRead {
    // the review re-reads the whole file on every change of a column, so answers are kept
    const key = `${String(country ?? "")}\u0001${String(raw ?? "")}`;
    const hit = memo.get(key);
    if (hit) return hit;
    if (memo.size > 60_000) memo.clear();
    const read = readCell(raw, country);
    memo.set(key, read);
    return read;
}
const memo = new Map<string, PhoneRead>();

function readCell(raw: unknown, country: unknown): PhoneRead {
    const home = toCountry(country);
    let text = tidyCell(raw);
    if (!text) return { ok: false, reason: "Empty" };

    const sci = fromScientific(text);
    if (sci === "short") return { ok: false, reason: "Excel shortened this number. Format the column as Text and save the file again" };
    if (sci) text = sci;

    text = text
        .replace(/^\+?(\d{7,})\.0+$/, "$1") // 9876543210.0
        .replace(/^.*?(?:phone=|wa\.me\/)/i, "")
        .replace(/\(\s*0\s*\)/g, " ") // +44 (0)20…
        .replace(/[\s,;]*(?:(?<![a-z])(?:extension|extn|ext|x)\.?|#)\s*:?\s*\d{1,6}\s*$/i, "");
    // words around the number: "p:", "Mob:", "(WhatsApp)", "- office"
    const words = text.replace(/\s+(?:or|and)\s+/gi, " / ").replace(/[^\d+\s()\-./,;|&\n]+/g, " ").trim();
    const hadDigits = /\d/.test(words);
    if (!hadDigits) return { ok: false, reason: "Not a phone number" };

    const cells = splitCell(words, home);
    const read = cells.map((c) => readOne(c, home));
    let found = read.filter((f): f is Found => f !== null);
    // "98765/43210" is one number with a slash in it
    if (!found.length && cells.length > 1) {
        const whole = readOne(words, home);
        if (whole) found = [whole];
    }
    if (!found.length) {
        // "1. 98765 43210" and "98765 43210 (2)": a list number, not a digit of the phone
        const bare = words.replace(/^\d{1,3}[.)]\s+/, "").replace(/\(\s*\d{1,2}\s*\)\s*$/, "");
        const alone = bare !== words ? readOne(bare, home) : null;
        if (alone?.sure) found = [alone];
    }
    if (!found.length) return { ok: false, reason: whyNot(cells[0], home) };

    // a mobile leads, then the rest in the order they stand in the cell
    const rank = (f: Found) => (!f.sure ? 2 : LANDLINE.has(String(f.number.getType())) ? 1 : 0);
    const ordered = found.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).map(({ f }) => f);
    const real = ordered.filter((f) => !isPlaceholder(String(f.number.nationalNumber)));
    if (!real.length) return { ok: false, reason: "Looks like a made-up number" };
    const best = real[0];
    const type = best.number.getType();
    // no plus and not the home country: digits that happen to fit another one, perhaps by a slip
    const foreign = Boolean(home) && best.sure && !best.assumed && best.number.countryCallingCode !== getCountryCallingCode(home!) && !/^\s*(?:\+|00|011)/.test(words) && !words.includes("+");
    return {
        ok: true,
        e164: best.number.number,
        country: best.number.country ?? null,
        assumedCountry: best.assumed,
        note: !best.sure ? "Unusual number, please check" : foreign ? `Read as a number in ${best.number.country ? countryName(best.number.country) : "another country"}, please check` : type && LANDLINE.has(type) ? "Landline, may not be on WhatsApp" : null,
        extras: [...new Set(real.slice(1).map((f) => f.number.number as string))].filter((n) => n !== best.number.number),
    };
}

/** "+91 98765 43210", easier to check by eye than the stored form. */
export function prettyPhone(e164: string): string {
    return parse(e164)?.formatInternational() ?? e164;
}

/**
 * Where a file's numbers without a country code are most likely from: the country most of its other
 * numbers name, else the US when they are written the American way, else `fallback`.
 */
export function guessCountry(cells: unknown[], fallback = "IN"): string {
    const votes = new Map<string, number>();
    let american = 0;
    let brackets = 0;
    let homeMobiles = 0;
    let filled = 0;
    let bare = 0;
    const home = toCountry(fallback) ?? "IN";
    for (const cell of cells.slice(0, 500)) {
        const text = tidyCell(cell);
        if (!text) continue;
        filled++;
        if (/^(?:\+|00)/.test(text)) {
            const r = readPhone(text);
            if (r.ok && r.country) votes.set(r.country, (votes.get(r.country) ?? 0) + 1);
            continue;
        }
        bare++;
        if (/^(?:1[ .-])?(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[ .-])\d{3}[ .-]\d{4}$/.test(text)) {
            american++;
            if (text.includes("(")) brackets++;
            const own = parse(text, home);
            if (own?.isValid() && own.getType() === "MOBILE") homeMobiles++;
        }
    }
    const top = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    // a few foreign numbers in a list say nothing about the rest
    if (top && top[1] / filled >= 0.3) return top[0];
    // "970-321-4567" can be an Indian mobile too; "(415) 555-0199" is only written so in America
    if (bare && american / bare > 0.6 && (brackets / american > 0.6 || homeMobiles / american < 0.5)) return "US";
    return home;
}

/** The country of the browser's or a campaign's time zone, for a first guess. */
export function countryOfTimezone(tz: string | null | undefined): string | null {
    const zone = String(tz || "");
    const known: Record<string, string> = { "Asia/Kolkata": "IN", "Asia/Calcutta": "IN", "Asia/Dubai": "AE", "Asia/Riyadh": "SA", "Asia/Qatar": "QA", "Asia/Singapore": "SG", "Europe/London": "GB", "Asia/Karachi": "PK", "Asia/Dhaka": "BD", "Asia/Colombo": "LK", "Asia/Kathmandu": "NP", "Asia/Jakarta": "ID", "Asia/Manila": "PH", "Asia/Kuala_Lumpur": "MY", "Africa/Johannesburg": "ZA", "Africa/Lagos": "NG", "Africa/Nairobi": "KE", "Europe/Berlin": "DE", "Europe/Paris": "FR", "Europe/Madrid": "ES", "Europe/Rome": "IT", "Europe/Amsterdam": "NL", "America/Sao_Paulo": "BR", "America/Mexico_City": "MX" };
    if (known[zone]) return known[zone];
    if (/^America\/(?:New_York|Chicago|Denver|Los_Angeles|Phoenix|Detroit|Anchorage)|^US\//.test(zone)) return "US";
    if (/^America\/(?:Toronto|Vancouver|Edmonton|Winnipeg|Halifax)/.test(zone)) return "CA";
    if (zone.startsWith("Australia/")) return "AU";
    return null;
}
