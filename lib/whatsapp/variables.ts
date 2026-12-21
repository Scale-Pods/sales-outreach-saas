/**
 * What fills each {{n}} of a WhatsApp campaign step, per lead. Shared by the browser and the server.
 *
 * A step stores one string per variable:
 *   "{{first_name}}"            a lead field
 *   "{{industry}}"              a column from the lead upload (kept in leads.custom_fields), any name
 *   "Acme team" / "Hi {{company}} team"   fixed text, with or without fields inside
 *   "ai:<instruction>"          a line the AI writes for each lead from its data and the knowledge base
 */
export const AI_PREFIX = "ai:";
export const AI_VALUE_MAX = 250;

export type ParamSource = { kind: "ai"; instruction: string } | { kind: "text"; template: string };

export function parseParam(p: string | null | undefined): ParamSource {
    const s = String(p ?? "");
    return s.toLowerCase().startsWith(AI_PREFIX) ? { kind: "ai", instruction: s.slice(AI_PREFIX.length).trim() } : { kind: "text", template: s };
}
export const aiParam = (instruction: string) => `${AI_PREFIX}${instruction.trim()}`;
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
    custom_fields?: Record<string, unknown> | null;
};

export const LEAD_FIELDS = [
    { key: "first_name", label: "First name" },
    { key: "last_name", label: "Last name" },
    { key: "full_name", label: "Full name" },
    { key: "company", label: "Company" },
    { key: "job_title", label: "Job title" },
    { key: "email", label: "Email" },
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
    };
    if (k in builtIn && !/^(custom_fields|custom_variables)\./i.test(raw)) return builtIn[k];
    const cf = lead.custom_fields || {};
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

/** The lead's data the AI may use, without the phone number. */
export function leadFacts(lead: LeadLike): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of LEAD_FIELDS) {
        const v = leadValue(lead, f.key);
        if (v && f.key !== "email" && f.key !== "full_name") out[f.label] = v;
    }
    for (const [k, v] of Object.entries(lead.custom_fields || {})) {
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
        if (alone.test(body)) hints.push(`{{${i + 1}}} sits on a line by itself. The AI's line will read best, and Meta is likelier to approve the template, when it's inside a sentence, like "I noticed {{${i + 1}}} and thought…".`);
    });
    return hints;
}
