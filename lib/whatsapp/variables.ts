/**
 * What fills each {{n}} of a WhatsApp campaign step, per lead. Shared by the browser and the server.
 *
 * A step stores one string per variable:
 *   "{{first_name}}"            a lead field
 *   "{{industry}}"              a column from the lead upload (kept in leads.custom_fields), any name
 *   "Acme team" / "Hi {{company}} team"   fixed text, with or without fields inside
 *   "ai:<instruction>"          a line the AI writes for each lead from its data and the knowledge base
 *   "ai:<instruction>|like:<example>"  the same, following an example the person wrote, in which
 *                               {invoice_amount} stands for that column of the lead
 */
import { isFullNameHeader } from "@/lib/leads/headers";
import { splitName } from "@/lib/leads/names";

export const AI_PREFIX = "ai:";
export const AI_VALUE_MAX = 250;
export const EMPTY_DEFAULT_MARKER = "|default:";
export const EMPTY_SKIP_MARKER = "|skip";
/** A value the template doesn't need (a location's name, say), deliberately left empty. */
export const OPTIONAL_BLANK = "|optional";

export const AI_EXAMPLE_MARKER = "|like:";
/** How long an example may be, and a line written from one (the whole message may have 1,024). */
export const AI_EXAMPLE_MAX = 600;

export type EmptyBehavior =
    | { mode: "default"; value: string }
    | { mode: "skip" }
    | { mode: "unset" };

export type ParamSource = { kind: "ai"; instruction: string; example?: string } | { kind: "text"; template: string };

/** Splits an encoded step parameter into its value source and explicit "If empty" behavior. */
export function parseParamWithEmpty(p: string | null | undefined): { source: ParamSource; onEmpty: EmptyBehavior } {
    let s = String(p ?? "");
    let onEmpty: EmptyBehavior = { mode: "unset" };

    const defaultIdx = s.lastIndexOf(EMPTY_DEFAULT_MARKER);
    if (defaultIdx >= 0) {
        onEmpty = { mode: "default", value: s.slice(defaultIdx + EMPTY_DEFAULT_MARKER.length) };
        s = s.slice(0, defaultIdx);
    } else if (s.endsWith(EMPTY_SKIP_MARKER)) {
        onEmpty = { mode: "skip" };
        s = s.slice(0, -EMPTY_SKIP_MARKER.length);
    }

    let source: ParamSource = { kind: "text", template: s };
    if (s.toLowerCase().startsWith(AI_PREFIX)) {
        const [instruction, ...rest] = s.slice(AI_PREFIX.length).split(AI_EXAMPLE_MARKER);
        const example = rest.join(AI_EXAMPLE_MARKER).trim();
        source = { kind: "ai", instruction: instruction.trim(), ...(example ? { example } : {}) };
    }
    return { source, onEmpty };
}

/** Encodes a step parameter together with its explicit "If empty" choice. */
export function encodeParamWithEmpty(base: string, onEmpty: EmptyBehavior): string {
    const cleanBase = String(base ?? "")
        .replace(/\|default:[\s\S]*$/, "")
        .replace(/\|skip$/, "");
    if (onEmpty.mode === "skip") return `${cleanBase}${EMPTY_SKIP_MARKER}`;
    // an empty one is kept, so "Use other text" stays chosen while its text is still to be typed
    if (onEmpty.mode === "default") {
        return `${cleanBase}${EMPTY_DEFAULT_MARKER}${onEmpty.value.trim()}`;
    }
    return cleanBase;
}

export function parseParam(p: string | null | undefined): ParamSource {
    return parseParamWithEmpty(p).source;
}
export const aiParam = (instruction: string, example = "") => `${AI_PREFIX}${instruction.trim()}${example.trim() ? `${AI_EXAMPLE_MARKER}${example.trim()}` : ""}`;
export const isAiParam = (p: string | null | undefined) => parseParam(p).kind === "ai";

/** The same key the lead import uses for a column header: lowercase, words joined by _. */
export const fieldKey = (k: string) =>
    String(k || "")
        .trim()
        .replace(/^(custom_fields|custom_variables)\./i, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");

/**
 * Meta refuses a variable value that is empty, or has line breaks, tabs or 4+ spaces in a row.
 * Also strips list markers and markdown an AI may add, so the value reads as part of the sentence.
 */
export function cleanValue(v: string, max = 1000): string {
    return String(v ?? "")
        .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
        .replace(/[\r\n\t]+/g, " ")
        .replace(/\*\*|__/g, "")
        .replace(/ {2,}/g, " ")
        .trim()
        .replace(/^["'“”]+|["'“”]+$/g, "")
        .trim()
        .slice(0, max)
        .trim();
}

export type LeadLike = {
    first_name?: string | null;
    last_name?: string | null;
    company?: string | null;
    job_title?: string | null;
    email?: string | null;
    website?: string | null;
    city?: string | null;
    state?: string | null;
    country?: string | null;
    /** extra columns: the email importer keeps them in custom_variables, older rows in custom_fields */
    custom_fields?: Record<string, unknown> | null;
    custom_variables?: Record<string, unknown> | null;
};

/** Every extra column a lead has, from both places the importers keep them (custom_variables wins). */
export function leadColumns(lead: LeadLike): Record<string, unknown> {
    const a = lead.custom_fields && typeof lead.custom_fields === "object" ? lead.custom_fields : {};
    const b = lead.custom_variables && typeof lead.custom_variables === "object" ? lead.custom_variables : {};
    return { ...a, ...b };
}

export const LEAD_FIELDS = [
    { key: "first_name", label: "First name" },
    { key: "last_name", label: "Last name" },
    { key: "full_name", label: "Full name" },
    { key: "company", label: "Company" },
    { key: "job_title", label: "Job title" },
    { key: "email", label: "Email" },
    { key: "website", label: "Website" },
    { key: "city", label: "City" },
    { key: "state", label: "State" },
    { key: "country", label: "Country" },
] as const;

/**
 * The lead's first and last name, whatever the sheet called them. A lead saved without either takes
 * them from an uploaded column that holds whole names ("customer_name", "employeeName").
 */
export function leadNames(lead: LeadLike): { first: string; last: string } {
    const first = String(lead.first_name || "").trim();
    const last = String(lead.last_name || "").trim();
    if (first && last) return { first, last };
    const cols = leadColumns(lead);
    const key = Object.keys(cols).find((k) => typeof cols[k] === "string" && String(cols[k]).trim() && isFullNameHeader(k));
    const whole = key ? splitName(cols[key]) : { first_name: "", last_name: "" };
    if (!first && !last) return { first: whole.first_name, last: whole.last_name };
    return { first, last: last || (first && whole.first_name.toLowerCase() === first.toLowerCase() ? whole.last_name : "") };
}

/**
 * For a lead with only one of the two names, the name it does have, so nobody is left out for a
 * missing last name. Not when the message already says that name: "Hi Rahul Rahul" helps no one.
 */
function otherName(lead: LeadLike, key: string, saidToo: string[]): string {
    const k = fieldKey(key);
    if (k !== "first_name" && k !== "last_name") return "";
    const other = k === "first_name" ? "last_name" : "first_name";
    if (saidToo.some((t) => [other, "full_name"].includes(fieldKey(t)))) return "";
    const names = leadNames(lead);
    return k === "first_name" ? names.last : names.first;
}

/** A lead's value for a field or upload column, or "" when it has none. */
export function leadValue(lead: LeadLike, key: string): string {
    const raw = String(key || "").trim();
    const k = fieldKey(raw);
    const names = /^(first|last|full)_name$/.test(k) ? leadNames(lead) : { first: "", last: "" };
    const builtIn: Record<string, string> = {
        first_name: names.first,
        last_name: names.last,
        full_name: [names.first, names.last].filter(Boolean).join(" "),
        company: lead.company || "",
        job_title: lead.job_title || "",
        email: lead.email || "",
        website: lead.website || "",
        city: lead.city || "",
        state: lead.state || "",
        country: lead.country || "",
    };
    // an empty built-in field falls through to an uploaded column of the same name
    if (builtIn[k] && !/^(custom_fields|custom_variables)\./i.test(raw)) return builtIn[k];
    const cf = leadColumns(lead);
    const bare = raw.replace(/^(custom_fields|custom_variables)\./i, "");
    let v: unknown = cf[bare] ?? cf[bare.toLowerCase()] ?? cf[k];
    if (v === undefined) {
        const hit = Object.keys(cf).find((x) => fieldKey(x) === k);
        if (hit) v = cf[hit];
    }
    return v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
}

const FIELD_TAG = /\{\{\s*([^{}]+?)\s*\}\}/g;
/** The fields the other values of a step put in the message. */
const saidBy = (params: readonly (string | null | undefined)[], except: string | null | undefined) =>
    params.filter((p) => p !== except).flatMap((p) => [...parseParamWithEmpty(p).source.kind === "text" ? String(p ?? "").matchAll(FIELD_TAG) : []].map((m) => m[1]));

/**
 * Fills {{field}} tags in fixed text from the lead. Unknown fields become "". A missing first or last
 * name becomes the one the lead has, unless `saidToo` (or the text itself) already says it.
 */
export function renderText(template: string, lead: LeadLike, saidToo: string[] = []): string {
    const text = String(template ?? "");
    const own = [...text.matchAll(FIELD_TAG)].map((m) => m[1]);
    return text.replace(FIELD_TAG, (_m, key: string) => leadValue(lead, key) || otherName(lead, key, [...saidToo, ...own.filter((t) => t !== key)]));
}

/**
 * A message with both a first and a last name, for a lead who has only one of them: "Hi there Rahul"
 * in place of "Hi Rahul ___", so a missing last name never leaves anyone out. Text a person typed for
 * the missing name wins. null when this isn't such a message or such a lead.
 */
function onlyName(param: string | null | undefined, lead: LeadLike, step: readonly (string | null | undefined)[]): string | null {
    const slot = (p: string | null | undefined) => {
        const { source } = parseParamWithEmpty(p);
        const tag = source.kind === "text" ? /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(source.template.trim())?.[1] : undefined;
        const k = tag ? fieldKey(tag) : "";
        return k === "first_name" || k === "last_name" ? k : null;
    };
    const mine = slot(param);
    if (!mine) return null;
    const { first, last } = leadNames(lead);
    if (Boolean(first) === Boolean(last)) return null;
    const order = step.map(slot).filter(Boolean);
    if (order.length !== 2 || order[0] === order[1]) return null;
    const missing = step.find((p) => slot(p) === (first ? "last_name" : "first_name"));
    if (defaultText(parseParamWithEmpty(missing).onEmpty, lead)) return null;
    return order[0] === mine ? "there" : first || last;
}

const TAG = /\{\{\s*([^{}]+?)\s*\}\}|\{\s*([^{}]+?)\s*\}/g;
/** The columns an example names, as {invoice_amount} or {{invoice_amount}}. */
export const exampleTags = (text: string): string[] => [...new Set([...String(text ?? "").matchAll(TAG)].map((m) => m[1] ?? m[2]))];

/** An example with one lead's own details in it, and the columns this lead has nothing in. */
export function fillExample(example: string, lead: LeadLike): { text: string; missing: string[]; facts: { tag: string; value: string }[] } {
    const missing: string[] = [];
    const facts: { tag: string; value: string }[] = [];
    const tags = exampleTags(example);
    const names = leadNames(lead);
    let dropped = false;
    const text = String(example ?? "").replace(TAG, (_m, a?: string, b?: string) => {
        const tag = (a ?? b)!;
        const value = cleanValue(leadValue(lead, tag) || otherName(lead, tag, tags.filter((t) => t !== tag)));
        // the example says the lead's only name already, so the other one is just left out
        if (!value && ["first_name", "last_name"].includes(fieldKey(tag)) && (names.first || names.last)) {
            dropped = true;
            return "";
        }
        if (!value) missing.push(tag);
        else if (!facts.some((f) => f.tag === tag)) facts.push({ tag, value });
        return value;
    });
    return { text: cleanValue(dropped ? text.replace(/ +(?=[,.!?;:]|$)/g, "") : text), missing: [...new Set(missing)], facts };
}

/** A default text for one lead. It may name columns too; without them it counts as no default. */
export function defaultText(onEmpty: EmptyBehavior, lead: LeadLike): string {
    if (onEmpty.mode !== "default") return "";
    const { text, missing } = fillExample(onEmpty.value, lead);
    return missing.length ? "" : text;
}

/** What an AI value can't be written without: the columns its example names that this lead lacks. */
export function aiMissing(source: ParamSource, lead: LeadLike): string[] {
    return source.kind === "ai" && source.example ? fillExample(source.example, lead).missing : [];
}
const spoken = (tags: string[]) => tags.map((t) => fieldKey(t).replace(/_/g, " ")).join(" or ");

/**
 * Resolves a non-AI step parameter for one lead WITHOUT any hidden "there" fallback.
 * - If non-empty: returns { ok: true, value }.
 * - If empty and default is set: returns { ok: true, value: default, usedDefault: true }.
 * - If empty and skip or unset: returns { ok: false, reason }.
 * `step` is every value of the same message, so a lead's only name isn't said twice in it.
 */
export function resolveParamValue(
    param: string | null | undefined,
    lead: LeadLike,
    step: readonly (string | null | undefined)[] = [],
): { ok: true; value: string; usedDefault?: boolean; otherName?: boolean } | { ok: false; reason: string } {
    if (param === OPTIONAL_BLANK) return { ok: true, value: "" };
    const { source, onEmpty } = parseParamWithEmpty(param);
    const fallback = defaultText(onEmpty, lead);
    if (source.kind === "ai") {
        const missing = aiMissing(source, lead);
        if (!missing.length) return { ok: true, value: "" };
        return fallback ? { ok: true, value: fallback, usedDefault: true } : { ok: false, reason: `Skipped: no ${spoken(missing)} for the AI line` };
    }

    const only = onlyName(param, lead, step);
    if (only) return { ok: true, value: only, otherName: true };
    const said = saidBy(step, param);
    const rendered = cleanValue(renderText(source.template, lead, said));
    if (rendered) {
        const one = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(source.template.trim())?.[1];
        return { ok: true, value: rendered, ...(one && !leadValue(lead, one).trim() ? { otherName: true } : {}) };
    }

    if (fallback) return { ok: true, value: fallback, usedDefault: true };
    const labelMatch = /\{\{\s*([^{}]+?)\s*\}\}/.exec(source.template.trim());
    const fieldName = labelMatch ? labelMatch[1].replace(/_/g, " ") : "required variable";
    if (labelMatch && otherName(lead, labelMatch[1], [])) return { ok: false, reason: `Skipped: no ${fieldName}, and the message already says their other name` };
    if (onEmpty.mode === "skip") {
        return { ok: false, reason: `Skipped: no ${fieldName}` };
    }
    return { ok: false, reason: `Skipped: empty value for ${fieldName} (no default set)` };
}

/**
 * Checks enrolled leads against every step variable before starting/resuming a campaign.
 * Returns warnings (empty for some leads) and blocking errors (empty for ALL leads with no default).
 */
export function checkMissingVariableCoverage(
    steps: { step_order: number; whatsapp_params?: string[] | null }[],
    leads: LeadLike[],
): { warnings: string[]; blocking: string[] } {
    const warnings: string[] = [];
    const blocking: string[] = [];
    if (!leads.length) return { warnings, blocking };

    for (const step of steps) {
        const params = step.whatsapp_params ?? [];
        params.forEach((param, idx) => {
            const { source, onEmpty } = parseParamWithEmpty(param);
            if (param === OPTIONAL_BLANK || (source.kind === "ai" && !source.example)) return;
            const named = source.kind === "ai" ? spoken([...new Set(leads.flatMap((l) => aiMissing(source, l)))]) : /\{\{\s*([^{}]+?)\s*\}\}/.exec(source.template.trim())?.[1].replace(/_/g, " ");
            const label = named || `variable {{${idx + 1}}}`;
            let missing = 0;
            for (const lead of leads) {
                if (source.kind === "ai" ? aiMissing(source, lead).length : !onlyName(param, lead, params) && !cleanValue(renderText(source.template, lead, saidBy(params, param)))) missing++;
            }
            if (missing === 0) return;
            const msg = `${missing} of ${leads.length} lead${leads.length === 1 ? "" : "s"} have no ${label} (Step ${step.step_order} {{${idx + 1}}}).`;
            const covered = onEmpty.mode === "default" && onEmpty.value.trim() !== "";
            if (missing === leads.length && onEmpty.mode !== "skip" && !covered) {
                blocking.push(`${msg} Choose a default value or "skip this lead".`);
            } else if (!covered) {
                warnings.push(msg);
            }
        });
    }
    return { warnings, blocking };
}

/**
 * What to send when a lead has nothing in a built-in field. Only the phone number is required, so a
 * missing name, company or country doesn't leave the lead out. An uploaded column (an amount, a date,
 * an invoice id) has no safe stand-in: those leads are skipped unless the person types other text.
 */
const STAND_IN: Record<string, string> = {
    first_name: "there",
    last_name: "there",
    full_name: "there",
    company: "your company",
    job_title: "your role",
    website: "your website",
    city: "your city",
    state: "your state",
    country: "your country",
    email: "your email",
};
export function emptyChoice(key: string, step: readonly (string | null | undefined)[] = []): EmptyBehavior {
    // next to the first name, "there" would read "Hi Rahul there": onlyName() handles a lead with one name
    if (/^(first|last)_name$/.test(fieldKey(key)) && saidBy(step, null).some((t) => /^(first|last|full)_name$/.test(fieldKey(t)) && fieldKey(t) !== fieldKey(key))) return { mode: "skip" };
    const text = STAND_IN[fieldKey(key)];
    return text ? { mode: "default", value: text } : { mode: "skip" };
}

/** The lead's data the AI may use, without the phone number. */
export function leadFacts(lead: LeadLike): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of LEAD_FIELDS) {
        const v = leadValue(lead, f.key);
        if (v && f.key !== "email" && f.key !== "full_name") out[f.label] = v;
    }
    for (const [k, v] of Object.entries(leadColumns(lead))) {
        if (v === null || v === undefined || v === "") continue;
        if (/phone|mobile|whatsapp|password|token|secret/i.test(k)) continue;
        out[k] = (typeof v === "object" ? JSON.stringify(v) : String(v)).slice(0, 500);
    }
    return out;
}

/**
 * How a campaign step's template will read with these values in place. `values[i]` is the text for
 * {{i+1}}; a missing one stays as {{n}}.
 */
export function fillTemplate(body: string, values: (string | null | undefined)[]): string {
    return String(body || "").replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, d) => values[Number(d) - 1] || `{{${d}}}`);
}

/**
 * Warnings for how a step's values sit in its template: an AI or long value alone on a line reads like
 * a list and Meta tends to refuse templates shaped that way, so we suggest putting it inside a sentence.
 */
export function layoutHints(body: string, params: string[]): string[] {
    const hints: string[] = [];
    params.forEach((p, i) => {
        if (!isAiParam(p)) return;
        const alone = new RegExp(`^[ \\t]*\\{\\{\\s*${i + 1}\\s*\\}\\}[ \\t]*[.,!?]?[ \\t]*$`, "m");
        if (alone.test(body)) hints.push(`{{${i + 1}}} sits on a line by itself. The AI line reads more naturally inside a sentence, like "I noticed {{${i + 1}}} and thought…".`);
    });
    return hints;
}
