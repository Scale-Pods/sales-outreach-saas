/**
 * What a campaign step looks like against the leads' real data, for the campaign editor:
 * every column the leads have (with how many have it), each lead's value for each variable, and
 * which leads would be skipped and why. Pure functions, used in the browser and in tests; the send
 * path uses the same resolveParamValue, so the editor and real sends always agree.
 */
import { LEAD_FIELDS, leadColumns, leadValue, parseParamWithEmpty, resolveParamValue, type LeadLike } from "./variables";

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
            if (/password|token|secret/i.test(k)) continue;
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

export type CellState = "value" | "default" | "ai" | "missing" | "unset";
export type Cell = { value: string; state: CellState };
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
        if (source.kind === "ai") return void cells.push({ value: "", state: "ai" });
        const r = resolveParamValue(p, lead);
        if (r.ok) return void cells.push({ value: r.value, state: r.usedDefault ? "default" : "value" });
        cells.push({ value: "", state: "missing" });
        reason ??= r.reason.replace(/^Skipped: /, "");
    });
    return { cells, sends: reason === null, reason };
}

export type ParamCoverage = { filled: number; usedDefault: number; missing: number; ai: boolean };

/** Per variable: how many leads have a value, use the default, or have nothing. */
export function stepCoverage(params: string[], leads: LeadLike[]): { params: ParamCoverage[]; sends: number; skipped: number } {
    const cov: ParamCoverage[] = params.map((p) => ({ filled: 0, usedDefault: 0, missing: 0, ai: parseParamWithEmpty(p).source.kind === "ai" }));
    let sends = 0;
    for (const l of leads) {
        const o = leadOutcome(params, l);
        o.cells.forEach((c, i) => {
            if (c.state === "value") cov[i].filled++;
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
