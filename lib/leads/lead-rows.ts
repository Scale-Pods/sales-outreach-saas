/**
 * From a parsed sheet to leads ready to import: which column is what (from its header and from the
 * values in it), every phone number read into E.164, names made fit to greet with, custom columns kept
 * under a clean name, and for each row whether it can be used and why not.
 *
 * Pure functions, shared by the WhatsApp campaign editor and the email importer, so the review on
 * screen is exactly what is sent to the server.
 */
import {
    MAX_CUSTOM_VARIABLES,
    STANDARD_LEAD_FIELDS,
    autoMapImportHeaders,
    detectPhoneSlot,
    headerSlug,
    isDialCodeHeader,
    isFullNameHeader,
    isPhoneHeader,
    parseDelimitedTextToMatrix,
    tableFromMatrix,
    type ImportTargetField,
    type ParsedTabularData,
} from "@/lib/email/lead-importer";
import { readPhone, toCountry, visibleText, type PhoneRead } from "./phone";
import { splitName, tidyName } from "./names";

export type LeadTarget = ImportTargetField | "full_name" | "dial_code" | "phone_2" | "phone_3";
export type LeadMapping = Record<string, LeadTarget>;

/** What a column can be, in the order a picker shows them. */
export const LEAD_TARGETS: { value: LeadTarget; label: string }[] = [
    { value: "phone", label: "Phone" },
    { value: "phone_2", label: "Phone 2 (backup)" },
    { value: "phone_3", label: "Phone 3 (backup)" },
    { value: "dial_code", label: "Phone country code" },
    { value: "full_name", label: "Full name" },
    { value: "first_name", label: "First name" },
    { value: "last_name", label: "Last name" },
    { value: "company", label: "Company" },
    { value: "job_title", label: "Job title" },
    { value: "email", label: "Email" },
    { value: "website", label: "Website" },
    { value: "city", label: "City" },
    { value: "state", label: "State or region" },
    { value: "country", label: "Country" },
    { value: "timezone", label: "Time zone" },
    { value: "custom", label: "Custom variable" },
    { value: "skip", label: "Don't import" },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** What exports write for "nothing here". Never sent to anyone as if it were a value. */
const NOTHING = /^(?:n\/?a|null|none|undefined|nan|not (?:available|applicable|provided)|-+|–|—|\.|#(?:n\/a|ref!?|value!?|name\??|div\/0!?|num!?))$/i;
export const cellValue = (raw: unknown): string => {
    const v = visibleText(raw).replace(/\s*\r?\n\s*/g, " ");
    return NOTHING.test(v) ? "" : v;
};

/** "Priya <priya@acme.com>; other@acme.com" → "priya@acme.com". */
export function cleanEmail(raw: unknown): string {
    const found = cellValue(raw).replace(/^mailto:/i, "").match(/[^\s<>;,"()]+@[^\s<>;,"()]+\.[^\s<>;,"()]+/);
    // o'brien@acme.com keeps its apostrophe; quotes around the whole address go
    return found ? found[0].replace(/^'+|['.]+$/g, "").toLowerCase() : "";
}

/* ───────────── pasted text ───────────── */

const isNumberCell = (c: string) => /^[+(\d][\d\s()+.\-]{6,}$/.test(c.trim());
/** Words people write next to a number that say what it is, not whose it is. Nobody is greeted "Hi Whatsapp". */
const NOT_A_NAME = /(?:^|[\s.])(?:mob(?:ile)?|ph(?:one)?|tel(?:ephone)?|cell|handphone|whats\s?app|wa|wsp|office|off|home|res(?:idence)?|work|ext(?:ension)?|numbers?|no|num|contact|fax|direct|landline|call|personal|primary|alternate|alt|main|desk|reception|hq|customer care|helpline|support|sales|accounts?|new|old|only|or|and|[a-z])(?=$|[\s.])/i;
/** "Naveen 98765 43210" or "98765 43210 - Naveen": no separator, but plainly two things. */
function nameAndNumber(cell: string): [name: string, number: string] | null {
    const c = cell.trim();
    const m = /^(\p{L}[\p{L}\p{M}.'’ ]*?)[\s:\-–]+(\+?[\d(][\d\s()+.\-]{6,})$/u.exec(c);
    const r = m ? null : /^(\+?[\d(][\d\s()+.\-]{6,}\d)[\s:\-–]+(\p{L}[\p{L}\p{M}.'’ ]*)$/u.exec(c);
    if (!m && !r) return null;
    const [name, number] = m ? [m[1], m[2]] : [r![2], r![1]];
    // an initial is part of a name ("R. Naveen"); a label or a lone letter isn't one
    const words = name.split(/\s+/).filter((w) => w.replace(/\./g, "").length > 1);
    return [!words.length || words.some((w) => NOT_A_NAME.test(w)) ? "" : name.trim(), number];
}

/**
 * In a pasted table, a line typed without separators ("Test Two - 98765 43211") lands whole in one
 * cell. Its name and number go to the columns the other lines have them in.
 */
function spreadLooseRows(matrix: string[][]): string[][] {
    const width = Math.max(...matrix.map((r) => r.length));
    const counts = Array.from({ length: width }, (_, i) => matrix.filter((r) => r.filter((c) => c.trim()).length > 1 && isNumberCell(r[i] ?? "")).length);
    const phone = counts.indexOf(Math.max(...counts));
    if (width < 2 || !counts[phone]) return matrix;
    const titled = matrix[0].findIndex((h, i) => i !== phone && /name/i.test(h));
    const name = titled >= 0 ? titled : phone === 0 ? 1 : 0;
    return matrix.map((r) => {
        const filled = r.map((c, i) => ({ c, i })).filter(({ c }) => c.trim());
        if (filled.length !== 1) return r;
        const [{ c }] = filled;
        const pair = isNumberCell(c) ? ["", c] : nameAndNumber(c);
        if (!pair) return r;
        const out = Array.from({ length: width }, () => "");
        out[name] = pair[0];
        out[phone] = pair[1];
        return out;
    });
}

/** Cells copied from Excel or Sheets, a comma list, or just numbers, one per line or all on one line. */
export function tableFromPaste(text: string): ParsedTabularData {
    const { matrix } = parseDelimitedTextToMatrix(text);
    const cells = matrix.map((r) => r.filter((c) => c.trim()));
    if (cells.some((r) => r.length > 1) && cells.every((r) => r.length > 0 && r.every(isNumberCell))) {
        // only numbers, several to a line: each one is a lead
        return tableFromMatrix([["Phone"], ...cells.flat().map((c) => [c])]);
    }
    if (cells.length && cells.every((r) => r.length === 1)) {
        const list = cells.map(([c]) => c);
        const pairs = list.map(nameAndNumber);
        if (pairs.filter(Boolean).length > cells.length / 2) {
            const titled = !pairs[0] && isPhoneHeader(list[0]) ? 1 : 0;
            return tableFromMatrix([["Name", "Phone"], ...list.map((c, i) => pairs[i] ?? (isNumberCell(c) ? ["", c] : [c, ""])).slice(titled)]);
        }
    }
    return tableFromMatrix(matrix.length ? spreadLooseRows(matrix) : matrix);
}

/* ───────────── which column is what ───────────── */

/** A header that says nothing about its column, so only the values can. A "Loan No" is never guessed to be a phone. */
const says_nothing = (h: string) => /^(?:column_\d+|contacts?|person|lead|leads|numbers?|no|customer|client|prospect)$/.test(headerSlug(h)) || headerSlug(h) === "";
const COMPANY_LIKE = /\b(?:ltd|limited|pvt|llp|llc|inc|corp|gmbh|company|enterprises|solutions|industries|traders|technologies|group)\b/i;

function column(rows: string[][], i: number, max = 60): string[] {
    const out: string[] = [];
    for (const r of rows) {
        const v = cellValue(r[i]);
        if (v) out.push(v);
        if (out.length >= max) break;
    }
    return out;
}
const share = (values: string[], test: (v: string) => boolean) => (values.length ? values.filter(test).length / values.length : 0);

/**
 * A first mapping of a sheet's columns. Headers decide where they are clear; the values decide where
 * they aren't ("Contact", "फ़ोन", or no header at all). `keepExtra` keeps every other filled column as
 * a custom variable, up to the limit, so it can be used in a message.
 */
export function guessMapping(headers: string[], rows: string[][], opts: { keepExtra?: boolean; country?: string } = {}): LeadMapping {
    const map: LeadMapping = { ...autoMapImportHeaders(headers) };
    const values = headers.map((_, i) => column(rows, i));
    const isNumber = (v: string) => readPhone(v, opts.country || "IN").ok || readPhone(v, "US").ok;
    const phones = values.map((v) => share(v, isNumber));
    const has = (t: LeadTarget) => headers.some((h) => map[h] === t);
    const free = () => headers.map((h, i) => ({ h, i })).filter(({ h }) => map[h] === "skip" || map[h] === "custom");

    headers.forEach((h, i) => {
        // "Country Code" next to a phone column holds +91, not a country name
        if (isDialCodeHeader(h) && share(values[i], (v) => /^\+?\d{1,3}(?:\.0+)?$/.test(v)) > 0.5) map[h] = "dial_code";
        if (map[h] === "first_name" && isFullNameHeader(h) && !has("last_name")) map[h] = "full_name";
        if (map[h] === "email" && values[i].length && share(values[i], (v) => v.includes("@")) < 0.2) map[h] = "skip";
    });

    // the phone column is the one with numbers in it
    const current = headers.findIndex((h) => map[h] === "phone");
    if (current >= 0 && values[current].length && phones[current] < 0.2) {
        const better = free().filter(({ h, i }) => isPhoneHeader(h) && phones[i] > 0.5)[0];
        if (better) {
            map[headers[current]] = "skip";
            map[better.h] = "phone";
        }
    }
    if (!has("email")) {
        const hit = free().find(({ i }) => share(values[i], (v) => EMAIL.test(cleanEmail(v))) > 0.6);
        if (hit) map[hit.h] = "email";
    }
    if (!has("phone")) {
        const hit = free()
            .filter(({ h, i }) => phones[i] > 0.6 && says_nothing(h))
            .sort((a, b) => phones[b.i] - phones[a.i])[0];
        if (hit) map[hit.h] = "phone";
    }

    // for WhatsApp, a WhatsApp column that is mostly filled beats a plain Phone column
    if (opts.keepExtra) {
        const now = headers.findIndex((h) => map[h] === "phone");
        const wa = headers.findIndex((h, i) => i !== now && /(?:^|_)(?:whatsapp|wa)(?=_|$)/.test(headerSlug(h)) && isPhoneHeader(h) && phones[i] > 0.5 && rows.filter((r) => cellValue(r[i])).length >= rows.length / 2);
        if (now >= 0 && wa >= 0 && !/whatsapp|(?:^|_)wa(?=_|$)/.test(headerSlug(headers[now]))) {
            map[headers[now]] = "skip";
            map[headers[wa]] = "phone";
        }
    }

    // more numbers for the same person, tried in turn when the first isn't on WhatsApp
    const backups = free()
        .filter(({ h, i }) => detectPhoneSlot(h) !== null && (!values[i].length || phones[i] > 0.3))
        .sort((a, b) => (detectPhoneSlot(a.h) ?? 9) - (detectPhoneSlot(b.h) ?? 9) || a.i - b.i);
    for (const { h } of backups) {
        const slot = !has("phone_2") ? "phone_2" : !has("phone_3") ? "phone_3" : null;
        if (slot) map[h] = slot;
        else if (map[h] === "custom") map[h] = "skip";
    }

    // no name column by its header: a column of words called "Contact", or one with no usable header
    const wordy = (i: number) => share(values[i], (v) => /^[\p{L}\p{M}.,'’()\- ]{2,60}$/u.test(v) && v.split(/\s+/).length <= 5 && !COMPANY_LIKE.test(v)) > 0.8;
    if (!has("first_name") && !has("full_name") && !has("last_name")) {
        const hit = free().find(({ h, i }) => says_nothing(h) && wordy(i));
        if (hit) map[hit.h] = "full_name";
        // a list with no header at all: name, then company
        const next = hit && /^column_\d+$/.test(headerSlug(hit.h)) && !has("company") ? free().find(({ h, i }) => i > hit.i && /^column_\d+$/.test(headerSlug(h)) && values[i].length > 0 && share(values[i], (v) => /\p{L}/u.test(v)) > 0.8) : null;
        if (next) map[next.h] = "company";
    }

    if (opts.keepExtra) {
        let room = MAX_CUSTOM_VARIABLES - headers.filter((h) => ["custom", "phone_2", "phone_3"].includes(map[h])).length;
        for (const { h, i } of free()) {
            if (map[h] !== "skip" || room <= 0 || !values[i].length || isDialCodeHeader(h)) continue;
            map[h] = "custom";
            room--;
        }
    }
    return map;
}

/** Changes one column's target, keeping every target except custom and skip on a single column. */
export function remap(map: LeadMapping, header: string, target: LeadTarget): LeadMapping {
    const next = { ...map };
    if (target !== "custom" && target !== "skip") for (const h of Object.keys(next)) if (h !== header && next[h] === target) next[h] = "skip";
    next[header] = target;
    // a full name replaces the split ones, and the other way round
    if (target === "full_name") for (const h of Object.keys(next)) if (h !== header && (next[h] === "first_name" || next[h] === "last_name")) next[h] = "skip";
    if (target === "first_name" || target === "last_name") for (const h of Object.keys(next)) if (h !== header && next[h] === "full_name") next[h] = "skip";
    return next;
}

/** How many of the custom variable slots a mapping uses (backup numbers are saved as custom ones). */
export const customCount = (map: LeadMapping) => Object.values(map).filter((t) => t === "custom" || t === "phone_2" || t === "phone_3").length;

const RESERVED = new Set<string>([...STANDARD_LEAD_FIELDS, "full_name", "phone_2", "phone_3", "phone_e164"]);

/**
 * The name each custom column is saved under, from the name the person gave it or its header:
 * "Renewal Date?" → renewal_date. Never the name of a built-in field, and never the same one twice.
 */
export function customKeys(headers: string[], map: LeadMapping, names: Record<string, string> = {}): Record<string, string> {
    const used = new Set<string>();
    const out: Record<string, string> = {};
    headers.forEach((h, i) => {
        if (map[h] !== "custom") return;
        // the same rule imports have always used, so a sheet uploaded again fills the same variables
        const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
        let base = plain(names[h] || "") || plain(h) || `column_${i + 1}`;
        if (RESERVED.has(base)) base = `${base}_info`;
        let key = base;
        for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
        used.add(key);
        out[h] = key;
    });
    return out;
}

/* ───────────── the leads ───────────── */

export type LeadRowStatus = "ready" | "check" | "duplicate" | "unusable";
export type ImportLead = {
    email?: string;
    phone?: string;
    first_name?: string;
    last_name?: string;
    custom_variables?: Record<string, string>;
    [field: string]: unknown;
};
export type LeadRow = {
    /** position in the sheet's data rows, from 0 */
    index: number;
    status: LeadRowStatus;
    /** why it can't be used, or what to look at */
    note: string | null;
    rawPhone: string;
    phone: PhoneRead | null;
    /** the number's country came from the file as a whole, not from this row */
    guessedCountry: boolean;
    lead: ImportLead;
};
export type LeadRowsResult = { rows: LeadRow[]; leads: ImportLead[]; counts: Record<LeadRowStatus, number>; keys: Record<string, string> };

const bytes = (s: string) => new TextEncoder().encode(s).length;
/** The server refuses a lead with more than 8 KB of custom values, so the longest ones are cut first. */
function fit(vars: Record<string, string>): Record<string, string> {
    for (const k of Object.keys(vars)) if (vars[k].length > 500) vars[k] = `${vars[k].slice(0, 497)}...`;
    while (bytes(JSON.stringify(vars)) > 8000) {
        const longest = Object.keys(vars).sort((a, b) => vars[b].length - vars[a].length)[0];
        vars[longest] = `${vars[longest].slice(0, Math.floor(vars[longest].length / 2))}...`;
    }
    return vars;
}

/**
 * Builds the leads. `need` is what a lead must have to be of use: a phone number for WhatsApp, or
 * either a phone number or an email. `fixes` holds numbers a person corrected on screen, by row.
 */
export function buildLeadRows(input: {
    headers: string[];
    rows: string[][];
    map: LeadMapping;
    /** names typed for custom columns, by header */
    names?: Record<string, string>;
    /** where numbers without a country code are from */
    country?: string;
    need: "phone" | "any";
    fixes?: Record<number, string>;
}): LeadRowsResult {
    const { headers, rows, map, names = {}, country = "IN", need, fixes = {} } = input;
    const keys = customKeys(headers, map, names);
    const at = (t: LeadTarget) => headers.findIndex((h) => map[h] === t);
    const idx = { email: at("email"), phone: at("phone"), phone_2: at("phone_2"), phone_3: at("phone_3"), dial: at("dial_code"), full: at("full_name"), country: at("country") };
    const plain = (["company", "job_title", "website", "country", "state", "city", "timezone"] as const).map((t) => [t, at(t)] as const).filter(([, i]) => i >= 0);
    const custom = headers.map((h, i) => [keys[h], i] as const).filter(([k]) => k);
    let room = MAX_CUSTOM_VARIABLES - customCount(map);
    const extraSlots: ("phone_2" | "phone_3")[] = [];
    for (const slot of ["phone_2", "phone_3"] as const) if (idx[slot] < 0 && room-- > 0) extraSlots.push(slot);

    const out: LeadRow[] = [];
    const byPhone = new Map<string, LeadRow>();
    const byEmail = new Map<string, LeadRow>();

    rows.forEach((r, index) => {
        const get = (i: number) => (i >= 0 ? cellValue(r[i]) : "");
        const lead: ImportLead = {};
        const vars: Record<string, string> = {};
        const notes: string[] = [];

        const email = cleanEmail(get(idx.email));
        if (email && EMAIL.test(email)) lead.email = email;
        if (idx.full >= 0) {
            const n = splitName(get(idx.full));
            if (n.first_name) lead.first_name = n.first_name;
            if (n.last_name) lead.last_name = n.last_name;
        } else {
            const first = tidyName(get(at("first_name")));
            const last = tidyName(get(at("last_name")));
            if (first) lead.first_name = first;
            if (last) lead.last_name = last;
            // no name column at all: "Test Two - 98765 43211" in the phone column says whose number it is
            if (at("first_name") < 0 && at("last_name") < 0) {
                const n = splitName(nameAndNumber(get(idx.phone))?.[0] ?? "");
                if (n.first_name) lead.first_name = n.first_name;
                if (n.last_name) lead.last_name = n.last_name;
            }
        }
        for (const [t, i] of plain) if (get(i)) lead[t] = get(i);
        for (const [k, i] of custom) if (get(i)) vars[k] = get(i);

        // the number: the lead's own country code first, then the file's country
        const own = toCountry(get(idx.dial)) ?? toCountry(get(idx.country));
        const read = (raw: string): PhoneRead | null => {
            if (!raw) return null;
            const first = readPhone(raw, own ?? country);
            if (first.ok || !own || own === toCountry(country)) return first;
            const second = readPhone(raw, country);
            return second.ok && second.assumedCountry ? { ...second, note: `Not a number from the lead's country, read as ${second.country}` } : second.ok ? second : first;
        };
        const rawPhone = fixes[index] ?? get(idx.phone);
        let phone = read(rawPhone);
        const backups = [read(get(idx.phone_2)), read(get(idx.phone_3))];
        if (!phone?.ok) {
            const b = backups.findIndex((x) => x?.ok);
            if (b >= 0) {
                notes.push(`${rawPhone ? "The first number can't be read" : "No first number"}, using phone ${b + 2}`);
                phone = backups[b];
                backups[b] = null;
            }
        }
        if (phone?.ok) {
            lead.phone = phone.e164;
            if (phone.note) notes.push(phone.note);
            const more = [...backups.flatMap((b) => (b?.ok ? [b.e164, ...b.extras] : [])), ...phone.extras].filter((n, i, all) => n !== lead.phone && all.indexOf(n) === i);
            const slots = [...(["phone_2", "phone_3"] as const).filter((s) => idx[s] >= 0), ...extraSlots];
            slots.sort().forEach((s, i) => more[i] && (vars[s] = more[i]));
        }
        if (Object.keys(vars).length) lead.custom_variables = fit(vars);

        const row: LeadRow = { index, status: "ready", note: null, rawPhone, phone, guessedCountry: Boolean(phone?.ok && phone.assumedCountry && !own), lead };
        const bad = phone && !phone.ok ? phone.reason : "No phone number";
        if (!lead.phone && (need === "phone" || !lead.email)) {
            // an empty line in the middle of a sheet isn't a lead at all
            if (!rawPhone && !Object.keys(lead).length) return;
            row.status = "unusable";
            row.note = need === "phone" || rawPhone ? bad : "No email or phone number";
            out.push(row);
            return;
        }
        if (!lead.phone && rawPhone) notes.push(`Saved without the phone number: ${bad.charAt(0).toLowerCase()}${bad.slice(1)}`);

        const twin = (need === "any" && lead.email ? byEmail.get(lead.email) : null) ?? (lead.phone && (need === "phone" || !lead.email) ? byPhone.get(lead.phone) : null);
        if (twin) {
            // The first row stays as it is. Mixing two rows could put one invoice's date next to another's
            // amount, or one person's surname on someone who shares their number.
            row.status = "duplicate";
            row.note = `Same ${lead.phone && byPhone.get(lead.phone) === twin ? "number" : "email"} as row ${twin.index + 1}`;
            out.push(row);
            return;
        }
        if (lead.email && byEmail.has(lead.email)) {
            // a shared office email: leads are unique by email, so this one is saved by its number
            notes.push(`Same email as row ${byEmail.get(lead.email)!.index + 1}, saved with the number only`);
            delete lead.email;
        }
        if (lead.email) byEmail.set(lead.email, row);
        if (lead.phone) byPhone.set(lead.phone, byPhone.get(lead.phone) ?? row);
        if (notes.length) {
            row.status = "check";
            row.note = notes.join(". ");
        }
        out.push(row);
    });

    const counts: Record<LeadRowStatus, number> = { ready: 0, check: 0, duplicate: 0, unusable: 0 };
    for (const r of out) counts[r.status]++;
    return { rows: out, leads: out.filter((r) => r.status === "ready" || r.status === "check").map((r) => r.lead), counts, keys };
}

/**
 * The leads as they are sent to be saved. A number whose country was only guessed to be India goes as
 * its ten digits, which every part of the app reads as Indian, so the guess isn't used to decide the
 * lead's time zone and the hour their emails go out.
 */
export function leadsToSave(result: LeadRowsResult): ImportLead[] {
    return result.rows
        .filter((r) => r.status === "ready" || r.status === "check")
        .map((r) => (r.guessedCountry && r.lead.phone?.startsWith("+91") ? { ...r.lead, phone: r.lead.phone.slice(3) } : r.lead));
}
