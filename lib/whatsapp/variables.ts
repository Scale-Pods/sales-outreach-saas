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

/** A lead's value for a field or upload column, or "" when it has none. */
export function leadValue(lead: LeadLike, key: string): string {
    const raw = String(key || "").trim();
    const k = fieldKey(raw);
    const builtIn: Record<string, string> = {
        first_name: lead.first_name || "",
        last_name: lead.last_name || "",
        full_name: [lead.first_name, lead.last_name].filter(Boolean).join(" "),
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

/** Fills {{field}} tags in fixed text from the lead. Unknown fields become "". */
export function renderText(template: string, lead: LeadLike): string {
    return String(template ?? "").replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_m, key: string) => leadValue(lead, key));
}

const TAG = /\{\{\s*([^{}]+?)\s*\}\}|\{\s*([^{}]+?)\s*\}/g;
/** The columns an example names, as {invoice_amount} or {{invoice_amount}}. */
export const exampleTags = (text: string): string[] => [...new Set([...String(text ?? "").matchAll(TAG)].map((m) => m[1] ?? m[2]))];

/** An example with one lead's own details in it, and the columns this lead has nothing in. */
export function fillExample(example: string, lead: LeadLike): { text: string; missing: string[]; facts: { tag: string; value: string }[] } {
    const missing: string[] = [];
    const facts: { tag: string; value: string }[] = [];
    const text = String(example ?? "").replace(TAG, (_m, a?: string, b?: string) => {
        const tag = (a ?? b)!;
        const value = cleanValue(leadValue(lead, tag));
        if (!value) missing.push(tag);
        else if (!facts.some((f) => f.tag === tag)) facts.push({ tag, value });
        return value;
    });
    return { text: cleanValue(text), missing: [...new Set(missing)], facts };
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
 */
export function resolveParamValue(
    param: string | null | undefined,
    lead: LeadLike,
): { ok: true; value: string; usedDefault?: boolean } | { ok: false; reason: string } {
    if (param === OPTIONAL_BLANK) return { ok: true, value: "" };
    const { source, onEmpty } = parseParamWithEmpty(param);
    const fallback = defaultText(onEmpty, lead);
    if (source.kind === "ai") {
        const missing = aiMissing(source, lead);
        if (!missing.length) return { ok: true, value: "" };
        return fallback ? { ok: true, value: fallback, usedDefault: true } : { ok: false, reason: `Skipped: no ${spoken(missing)} for the AI line` };
    }

    const rendered = cleanValue(renderText(source.template, lead));
    if (rendered) return { ok: true, value: rendered };

    if (fallback) return { ok: true, value: fallback, usedDefault: true };
    const labelMatch = /\{\{\s*([^{}]+?)\s*\}\}/.exec(source.template.trim());
    const fieldName = labelMatch ? labelMatch[1].replace(/_/g, " ") : "required variable";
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
                if (source.kind === "ai" ? aiMissing(source, lead).length : !cleanValue(renderText(source.template, lead))) missing++;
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
