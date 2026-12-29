/**
 * What a campaign step looks like against the leads' real data, for the campaign editor:
 * every column the leads have (with how many have it), each lead's value for each variable, and
 * which leads would be skipped and why. Pure functions, used in the browser and in tests; the send
 * path uses the same resolveParamValue, so the editor and real sends always agree.
 */
import { fieldKey, fillExample, LEAD_FIELDS, leadColumns, leadValue, parseParamWithEmpty, resolveParamValue, type LeadLike } from "./variables";

export type DataColumn = { key: string; label: string; kind: "field" | "column"; filled: number; sample: string };

/** Built-in fields and uploaded columns, filled ones first. Phone-like and secret-like columns are left out. */
export function dataColumns(leads: LeadLike[], labels: Record<string, string> = {}): DataColumn[] {
    const out: DataColumn[] = LEAD_FIELDS.map((f) => {
        let filled = 0;
        let sample = "";
        for (const l of leads) {
            const v = leadValue(l, f.key).trim();
            if (v) {
                filled++;
                if (!sample) sample = v.slice(0, 60);
            }
        }
        return { key: f.key, label: f.label, kind: "field" as const, filled, sample };
    });
    const cols = new Map<string, DataColumn>();
    for (const l of leads) {
        for (const [k, v] of Object.entries(leadColumns(l))) {
            // backup numbers are for sending, not for the message
            if (/password|token|secret/i.test(k) || /^phone_[2-5]$/.test(k)) continue;
            const text = v === null || v === undefined || typeof v === "object" ? "" : String(v).trim();
            const c = cols.get(k) ?? { key: k, label: labels[k] || k, kind: "column" as const, filled: 0, sample: "" };
            if (text) {
                c.filled++;
                if (!c.sample) c.sample = text.slice(0, 60);
            }
            cols.set(k, c);
        }
    }
    return [...out, ...cols.values()].sort((a, b) => b.filled - a.filled || (a.kind === b.kind ? 0 : a.kind === "field" ? -1 : 1));
}

/** Words that say what a variable is, for the names people give them and the text around them. */
const SAME: Record<string, string[]> = {
    first_name: ["first_name", "name", "firstname", "customer_name", "client_name", "lead_name", "contact_name", "customer", "user_name"],
    company: ["company", "company_name", "business", "business_name", "firm", "organization", "organisation", "brand"],
    job_title: ["job_title", "title", "role", "designation", "position"],
    city: ["city", "location", "town"],
    email: ["email", "email_address"],
    website: ["website", "site", "domain"],
};
const COMMON = new Set(["your", "this", "that", "with", "from", "have", "will", "been", "name", "date", "info", "number", "column"]);
/** "31 Dec 2026", "31/12/2026", "2026-12-31" */
const DATE_LIKE = /^\d{4}-\d{1,2}-\d{1,2}|^\d{1,2}[\s/.-](?:\d{1,2}|[a-z]{3,9})[\s/.,-]+\d{2,4}\b|^[a-z]{3,9}\.? \d{1,2},? \d{4}/i;
/** "renews" and "Renewal" share a stem. */
const stems = (s: string) =>
    s
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length > 2 && !COMMON.has(w))
        .map((w) => w.slice(0, 5));

/**
 * The column a variable most likely stands for, or null when the template gives no clue. Looks at the
 * variable's own name ({{company}}), then the words around it ("Hi {{1}}", "your {{2}} plan"). Only
 * columns these leads have are offered: a wrong column in a message is worse than one left to choose.
 */
export function suggestColumn(slot: { name?: string; kind: string; label: string }, body: string, cols: DataColumn[], taken: string[] = []): DataColumn | null {
    if (slot.kind !== "body" && slot.kind !== "header") return null;
    const open = cols.filter((c) => c.filled > 0 && !taken.includes(c.key));
    const byKey = (...keys: string[]) => keys.map((k) => open.find((c) => c.key === k)).find(Boolean) ?? null;
    const name = slot.name && !/^\d+$/.test(slot.name) ? fieldKey(slot.name) : "";
    if (name) {
        const exact = open.find((c) => c.key === name || fieldKey(c.label) === name);
        if (exact) return exact;
        const field = Object.entries(SAME).find(([, words]) => words.includes(name))?.[0];
        if (field) return byKey(field, ...(field === "first_name" ? ["full_name"] : []));
        const mine = stems(name.replace(/_/g, " "));
        return open.find((c) => c.kind === "column" && stems(`${c.key} ${c.label}`.replace(/_/g, " ")).some((x) => mine.includes(x))) ?? null;
    }
    const at = body.search(new RegExp(`\\{\\{\\s*${slot.name ?? ""}\\s*\\}\\}`));
    if (at < 0) return null;
    const before = body.slice(0, at);
    const after = body.slice(at).replace(/^\{\{[^}]*\}\}/, "");
    if (/(?:^|[\s*_])(?:hi|hii|hey|hello|dear|namaste|hola|bonjour|good\s+(?:morning|afternoon|evening))[\s,*_]*$/i.test(before)) return byKey("first_name", "full_name");
    // the same sentence only, nearest words first
    const near = [...stems(before.split(/[.!?\n]|\{\{[^}]*\}\}/).pop() ?? "").reverse().slice(0, 5), ...stems(after.split(/[.!?\n]|\{\{/)[0]).slice(0, 4)];
    const nearest = (from: DataColumn[]) => {
        for (const w of near) {
            const hit = from.find((c) => stems(`${c.key} ${c.label}`.replace(/_/g, " ")).includes(w));
            if (hit) return hit;
        }
        return null;
    };
    // "due on {{3}}" asks for a date, "the amount due is {{3}}" doesn't
    const dates = open.filter((c) => DATE_LIKE.test(c.sample));
    const rest = open.filter((c) => !dates.includes(c));
    const asksDate = /\b(?:on|by|since|before|until|till|from|dated|due|date|expires?|ends?)\s*:?\s*[*_]*$/i.test(before);
    const hit = (asksDate ? nearest(dates) : null) ?? nearest(rest);
    if (hit) return hit;
    if (dates.length === 1 && /\b(?:since|before|until|till|dated|due(?: on| by)?|date(?: is)?)\s*:?\s*[*_]*$/i.test(before)) return dates[0];
    if (/\b(?:at|for|team at|work at|people at)\s*[*_]*$/i.test(before) && !/^\s*(?:am|pm|o'clock|:\d)/i.test(after)) return byKey("company");
    return null;
}

export type CellState = "value" | "default" | "ai" | "missing" | "unset";
export type Cell = { value: string; state: CellState; /** the lead's other name, as this one is missing */ otherName?: boolean };
export type LeadOutcome = { cells: Cell[]; sends: boolean; reason: string | null };

/** One lead against one step's variables: each {{n}}'s value and whether the message goes out. */
export function leadOutcome(params: string[], lead: LeadLike): LeadOutcome {
    const cells: Cell[] = [];
    let reason: string | null = null;
    params.forEach((p, i) => {
        if (!p || !String(p).trim()) {
            cells.push({ value: "", state: "unset" });
            reason ??= `{{${i + 1}}} isn't filled in yet`;
            return;
        }
        const { source } = parseParamWithEmpty(p);
        if (source.kind === "ai" && !source.instruction && !source.example) {
            cells.push({ value: "", state: "unset" });
            reason ??= `the AI hasn't been told what to write for {{${i + 1}}}`;
            return;
        }
        const r = resolveParamValue(p, lead, params);
        // the AI writes it when the message goes out, unless its example needs something this lead lacks
        if (source.kind === "ai" && r.ok && !r.usedDefault) return void cells.push({ value: source.example ? fillExample(source.example, lead).text : "", state: "ai" });
        if (r.ok) return void cells.push({ value: r.value, state: r.usedDefault ? "default" : "value", ...(r.otherName ? { otherName: true } : {}) });
        cells.push({ value: "", state: "missing" });
        reason ??= r.reason.replace(/^Skipped: /, "");
    });
    return { cells, sends: reason === null, reason };
}

export type ParamCoverage = { filled: number; usedDefault: number; missing: number; ai: boolean; /** of `filled`: got their other name */ otherName?: number };

/** Per variable: how many leads have a value, use the default, or have nothing. */
export function stepCoverage(params: string[], leads: LeadLike[]): { params: ParamCoverage[]; sends: number; skipped: number } {
    const cov: ParamCoverage[] = params.map((p) => ({ filled: 0, usedDefault: 0, missing: 0, ai: parseParamWithEmpty(p).source.kind === "ai" }));
    let sends = 0;
    for (const l of leads) {
        const o = leadOutcome(params, l);
        o.cells.forEach((c, i) => {
            if (c.state === "value") {
                cov[i].filled++;
                if (c.otherName) cov[i].otherName = (cov[i].otherName ?? 0) + 1;
            }
            else if (c.state === "default") cov[i].usedDefault++;
            else if (c.state === "missing" || c.state === "unset") cov[i].missing++;
        });
        if (o.sends) sends++;
    }
    return { params: cov, sends, skipped: leads.length - sends };
}

/** "Naveen Kumar", else the phone number. */
export function leadName(lead: LeadLike & { phone_e164?: string | null }): string {
    return [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.phone_e164 || lead.email || "Lead";
}
