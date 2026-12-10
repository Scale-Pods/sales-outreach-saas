/** One date filter for the whole tool: the picker (client) and the API routes (server) both read this. */

export type RangePreset = "today" | "7d" | "14d" | "1m" | "3m" | "6m" | "all" | "custom";
/** custom: from / to are local days, yyyy-MM-dd */
export type DateRangeValue = { preset: RangePreset; from?: string; to?: string };

export const DEFAULT_RANGE: DateRangeValue = { preset: "7d" };

export const RANGE_PRESETS: { id: RangePreset; label: string }[] = [
    { id: "today", label: "Today" },
    { id: "7d", label: "Last 7 days" },
    { id: "14d", label: "Last 14 days" },
    { id: "1m", label: "Last month" },
    { id: "3m", label: "Last 3 months" },
    { id: "6m", label: "Last 6 months" },
    { id: "all", label: "All time" },
];

const localDay = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d);
};

/** Whole local days; null = no limit on that side. */
export function rangeBounds(v: DateRangeValue, now = new Date()): { from: Date | null; to: Date | null } {
    if (v.preset === "all") return { from: null, to: null };
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    if (v.preset === "custom" && v.from) {
        const to = localDay(v.to || v.from);
        to.setHours(23, 59, 59, 999);
        return { from: localDay(v.from), to };
    }
    if (v.preset === "7d") start.setDate(start.getDate() - 6);
    if (v.preset === "14d") start.setDate(start.getDate() - 13);
    if (v.preset === "1m") start.setMonth(start.getMonth() - 1);
    if (v.preset === "3m") start.setMonth(start.getMonth() - 3);
    if (v.preset === "6m") start.setMonth(start.getMonth() - 6);
    return { from: start, to: end };
}

/** Query string for an API route: "from=…&to=…" or "range=all". */
export function rangeQuery(v: DateRangeValue): string {
    const { from, to } = rangeBounds(v);
    if (!from) return "range=all";
    return `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent((to ?? new Date()).toISOString())}`;
}

export type ServerRange = { from: string | null; to: string | null };

/** Server side. Nothing asked for = last 7 days, so a route never loads all history by accident. */
export function readRange(params: URLSearchParams): ServerRange {
    if (params.get("range") === "all") return { from: null, to: null };
    const iso = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
    const from = iso(params.get("from"));
    const to = iso(params.get("to"));
    if (from || to) return { from, to };
    return { from: new Date(Date.now() - 7 * 86_400_000).toISOString(), to: null };
}

/** PostgREST filter, e.g. "&started_at=gte.…&started_at=lte.…" ("" for all time). */
export function rangeFilter(column: string, r: ServerRange): string {
    return (r.from ? `&${column}=gte.${encodeURIComponent(r.from)}` : "") + (r.to ? `&${column}=lte.${encodeURIComponent(r.to)}` : "");
}
