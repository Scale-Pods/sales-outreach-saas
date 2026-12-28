"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, BarChart2, RefreshCw, TriangleAlert } from "lucide-react";
import { Button, Callout, Card, EmptyState, Page, PageHeader, Select, Tabs, cx, WIDE } from "@/components/saas/ui";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import type { Totals, WhatsAppAnalytics as Data } from "@/lib/whatsapp/analytics";
import { REPLY_LABEL } from "@/lib/whatsapp/reply-groups";
import { countryName } from "@/lib/whatsapp/country-hours";

/** What WhatsApp campaigns did: sent, delivered, read, failed and why, and what people wrote back. */
type Row = Totals & { key: string; name?: string };
export type Answer = Omit<Data, "campaigns"> & { campaigns: Row[]; options: { id: string; name: string }[]; empty: boolean };
type Series = { key: "sent" | "delivered" | "read" | "failed" | "replied" | "positive"; label: string; color: string };

const n = (x: number) => x.toLocaleString();
const pct = (part: number, of: number) => (of ? `${Math.round((part / of) * 1000) / 10}%` : "0%");
const outOf = (part: number, whole: number) => `${n(part)} of ${n(whole)}`;
const dayLabel = (d: string, long = false) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC", ...(long ? { weekday: "short" } : {}) });

// Color says what a thing is, the same everywhere on these pages: blue for messages, violet for replies,
// red for failures. Within a family the stronger step is further along (sent, delivered, read).
export const COLORS = `
.wa-viz { --v-sent: #86b6ef; --v-delivered: #3f87da; --v-read: #1b55a6; --v-replied: #a697e6; --v-positive: #5a3ec2; --v-failed: #d1504b; }
.dark .wa-viz { --v-sent: #2f5f9e; --v-delivered: #4a8fe0; --v-read: #9cc7fa; --v-replied: #5f50ac; --v-positive: #ab9bf6; --v-failed: #e5736e; }`;
export const SENDS: Series[] = [
    { key: "sent", label: "Sent", color: "var(--v-sent)" },
    { key: "delivered", label: "Delivered", color: "var(--v-delivered)" },
    { key: "read", label: "Read", color: "var(--v-read)" },
];
export const REPLIES: Series[] = [
    { key: "replied", label: "Replies", color: "var(--v-replied)" },
    { key: "positive", label: "Positive", color: "var(--v-positive)" },
];

export function WhatsAppAnalytics() {
    const { query } = useDateRange();
    const [campaign, setCampaign] = useState("all");
    const [data, setData] = useState<Answer | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [table, setTable] = useState<"campaigns" | "steps" | "countries" | "days">("campaigns");
    const run = useRef(0);

    const load = useCallback(async () => {
        const mine = ++run.current;
        setLoading(true);
        setError(null);
        try {
            const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
            const res = await fetch(`/api/whatsapp/analytics?${query}&tz=${encodeURIComponent(tz)}${campaign === "all" ? "" : `&campaign_id=${encodeURIComponent(campaign)}`}`, { cache: "no-store" });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
            // a slow answer for an earlier choice must not replace the current one
            if (mine === run.current) setData(json as Answer);
        } catch (e: any) {
            if (mine === run.current) setError(e?.message || "The numbers couldn't be loaded.");
        } finally {
            if (mine === run.current) setLoading(false);
        }
    }, [query, campaign]);
    useEffect(() => void load(), [load]);

    const rows = useMemo<Row[]>(() => {
        if (!data) return [];
        if (table === "campaigns") return data.campaigns;
        if (table === "steps") return data.steps.map((s) => ({ ...s, name: `Step ${s.key}` }));
        if (table === "countries") return data.countries.map((c) => ({ ...c, name: c.key ? countryName(c.key) : "Unknown" }));
        return [...data.days].reverse().map((d) => ({ key: d.day, name: dayLabel(d.day, true), booking: 0, ooo: 0, auto: 0, opted_out: 0, ...d }));
    }, [data, table]);
    const t = data?.totals;
    const p = data?.previous;
    // with nothing in the period before, one note under the figures says so instead of every figure
    const before = hasActivity(p) ? p : undefined;

    return (
        <Page width={WIDE}>
            <style>{COLORS}</style>
            <PageHeader title="WhatsApp analytics" description="What your campaigns sent, what arrived, and what people wrote back." />
            <div className="flex flex-wrap items-center gap-2">
                <div className="w-full sm:w-[260px]">
                    <Select value={campaign} onChange={(e) => setCampaign(e.target.value)} options={[{ value: "all", label: "All campaigns" }, ...(data?.options ?? []).map((c) => ({ value: c.id, label: c.name }))]} aria-label="Campaign" />
                </div>
                <DateRangePicker align="start" />
                <Button size="sm" variant="ghost" icon={RefreshCw} loading={loading && Boolean(data)} onClick={load}>
                    Refresh
                </Button>
            </div>
            {error && (
                <Callout tone="red" icon={TriangleAlert} title="Couldn't load the numbers">
                    {error}
                </Callout>
            )}
            {!data && !error && (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true" aria-label="Loading analytics">
                    {Array.from({ length: 8 }, (_, i) => (
                        <div key={i} className="glass h-[88px] animate-pulse rounded-lg" />
                    ))}
                </div>
            )}
            {data && t && data.empty && !data.stopped.length && (
                <Card flat>
                    <EmptyState flat icon={BarChart2} title="Nothing sent in these dates" description="Numbers show here once a WhatsApp campaign sends. Try other dates or another campaign." />
                    <div className="mt-2 flex justify-center">
                        <Button href="/dashboard/whatsapp/campaigns" variant="secondary">
                            Go to campaigns
                        </Button>
                    </div>
                </Card>
            )}
            {data && t && !(data.empty && !data.stopped.length) && (
                <div className={cx("wa-viz space-y-5 transition-opacity duration-200", loading && "opacity-60")}>
                    {data.truncated && <Callout tone="blue" title="Showing the newest messages">There are more messages in these dates than this page counts at once. Pick fewer days or one campaign for exact numbers.</Callout>}
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 border-b border-tint/[0.08] pb-2 lg:grid-cols-4">
                        <Tile label="Sent" value={n(t.sent)} now={t.sent} before={before?.sent} />
                        <Tile label="Delivered" value={pct(t.delivered, t.sent)} detail={outOf(t.delivered, t.sent)} now={t.delivered} before={before?.delivered} />
                        <Tile label="Read" value={pct(t.read, t.sent)} detail={outOf(t.read, t.sent)} now={t.read} before={before?.read} hint="Some people turn off read receipts, so the real number can be higher." />
                        <Tile label="Failed" value={pct(t.failed, t.sent + t.failed)} detail={outOf(t.failed, t.sent + t.failed)} now={t.failed} before={before?.failed} lowerIsBetter />
                        <Tile label="Replies" value={pct(t.replied, t.sent)} detail={outOf(t.replied, t.sent)} now={t.replied} before={before?.replied} hint="People who wrote back, each counted once. Automated messages are counted apart." />
                        <Tile label="Positive replies" value={n(t.positive)} detail={t.replied ? `${pct(t.positive, t.replied)} of replies` : undefined} now={t.positive} before={before?.positive} hint="Interested, or wants to book." />
                        <Tile label="Booking interest" value={n(t.booking)} now={t.booking} before={before?.booking} hint="Asked for a call, a meeting, a demo or a time." />
                        <Tile label="Automated" value={n(t.ooo + t.auto)} detail={t.ooo || t.auto ? `${n(t.ooo)} out of office, ${n(t.auto)} auto replies` : undefined} now={t.ooo + t.auto} before={before ? before.ooo + before.auto : undefined} neutral />
                        {p && !before && <NothingBefore />}
                    </div>

                    <div className="grid gap-5 lg:grid-cols-2">
                        <Card flat title="Messages by day">
                            <Trend data={data.days} series={SENDS} empty="Nothing sent on these days." />
                        </Card>
                        <Card flat title="Replies by day">
                            <Trend data={data.days} series={REPLIES} empty="No replies on these days." />
                        </Card>
                    </div>

                    <div className="grid gap-5 lg:grid-cols-2">
                        <Card flat title="Why messages failed" description="What Meta answered, most common first.">
                            {data.failures.length ? (
                                <Bars rows={data.failures.map((f) => ({ key: `${f.category}:${f.reason}`, label: f.reason, note: f.guidance, count: f.count }))} color="var(--v-failed)" />
                            ) : (
                                <p className="text-[13px] text-fg-3">No message failed in these dates.</p>
                            )}
                            {data.stopped.length > 0 && (
                                <div className="mt-5 border-t pt-4" style={{ borderColor: "var(--line)" }}>
                                    <p className="mb-2 text-[13px] font-semibold text-fg">Leads that were stopped</p>
                                    <ul className="space-y-1.5">
                                        {data.stopped.map((s) => (
                                            <li key={s.reason} className="flex items-baseline justify-between gap-3 text-[12.5px]">
                                                <span className="text-fg-2">{s.reason}</span>
                                                <span className="tabular-nums text-fg">{n(s.count)}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                        </Card>
                        <Card flat title="What people said" description="Each person once, sorted by the AI when their message came in.">
                            {data.groups.length ? (
                                <Bars rows={[...data.groups].sort((a, b) => b.count - a.count).map((g) => ({ key: g.group, label: REPLY_LABEL[g.group], count: g.count }))} color="var(--v-positive)" />
                            ) : (
                                <p className="text-[13px] text-fg-3">No replies in these dates.</p>
                            )}
                            <Link href="/dashboard/whatsapp/messages" className="mt-4 inline-block text-[12.5px] font-medium text-fg-2 underline-offset-2 hover:underline">
                                Open the conversations
                            </Link>
                        </Card>
                    </div>

                    <Card flat className="sp-rule" title="Breakdown">
                        <Tabs
                            variant="line"
                            value={table}
                            onChange={(v) => setTable(v as typeof table)}
                            tabs={[
                                { value: "campaigns", label: "Campaigns" },
                                { value: "steps", label: "Steps" },
                                { value: "countries", label: "Countries" },
                                { value: "days", label: "Days" },
                            ]}
                        />
                        <div className="mt-3 max-h-[440px] overflow-auto">
                            <table className="w-full min-w-[640px] text-left text-[12.5px]">
                                <thead className="sticky top-0 bg-canvas">
                                    <tr className="text-[11.5px] text-fg-3">
                                        {["Name", "Sent", "Delivered", "Read", "Failed", "Replies", "Positive", ...(table === "days" ? [] : ["Booking"])].map((h, i) => (
                                            <th key={h} className={cx("px-2 py-2 font-medium", i > 0 && "text-right")}>
                                                {h}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((r) => (
                                        <tr key={r.key || "unknown"} className="border-t" style={{ borderColor: "var(--line)" }}>
                                            <td className="max-w-[240px] truncate px-2 py-2 text-fg">{r.name}</td>
                                            <Num v={r.sent} />
                                            <Num v={r.delivered} of={r.sent} />
                                            <Num v={r.read} of={r.sent} />
                                            <Num v={r.failed} of={r.sent + r.failed} />
                                            <Num v={r.replied} of={r.sent} />
                                            <Num v={r.positive} />
                                            {table !== "days" && <Num v={r.booking} />}
                                        </tr>
                                    ))}
                                    {rows.length === 0 && (
                                        <tr>
                                            <td colSpan={8} className="px-2 py-6 text-center text-fg-3">
                                                Nothing here yet.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </Card>
                </div>
            )}
        </Page>
    );
}

function Num({ v, of }: { v: number; of?: number }) {
    return (
        <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-fg">
            {n(v)}
            {of !== undefined && of > 0 && <span className="ml-1 text-[11px] text-fg-3">{pct(v, of)}</span>}
        </td>
    );
}

export function Tile({ label, value, detail, now, before, hint, lowerIsBetter, neutral }: { label: string; value: string; detail?: string; now: number; before?: number; hint?: string; lowerIsBetter?: boolean; neutral?: boolean }) {
    const change = before ? Math.round(((now - before) / before) * 100) : null;
    const good = change !== null && (lowerIsBetter ? change < 0 : change > 0);
    return (
        <div className="px-4 py-3" title={hint}>
            <p className="text-[12px] text-fg-3">{label}</p>
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span className="text-[22px] font-semibold tracking-[-0.02em] text-fg">{value}</span>
                {detail && <span className="text-[12px] tabular-nums text-fg-3">{detail}</span>}
            </p>
            {before !== undefined && (
                <p className={cx("mt-1 flex items-center gap-0.5 text-[11.5px] tabular-nums", change === null || change === 0 || neutral ? "text-fg-3" : good ? "text-success" : "text-danger")}>
                    {change === null ? (
                        before === 0 && now > 0 ? "None in the period before" : "\u00a0"
                    ) : change === 0 ? (
                        "Same as before"
                    ) : (
                        <>
                            {change > 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                            {Math.abs(change)}% {change > 0 ? "more" : "fewer"} than before
                        </>
                    )}
                </p>
            )}
        </div>
    );
}

/** Up to about a month each day gets its own columns; beyond that they are too thin to read, so it's lines. */
const MOST_COLUMN_DAYS = 32;

/** The top of the scale and the steps up to it: whole numbers, and at least 4 so one message doesn't tower. */
function scale(most: number) {
    const rough = Math.max(most, 4) / 4;
    const unit = 10 ** Math.floor(Math.log10(rough));
    const step = Math.ceil([1, 2, 2.5, 5, 10].map((m) => m * unit).find((v) => v >= rough)!);
    const top = Math.ceil(Math.max(most, 4) / step) * step;
    return { top, ticks: Array.from({ length: top / step + 1 }, (_, i) => i * step) };
}

export function Trend({ data, series, empty }: { data: Answer["days"]; series: Series[]; empty: string }) {
    const [at, setAt] = useState<number | null>(null);
    const count = data.length;
    const columns = count <= MOST_COLUMN_DAYS;
    const most = Math.max(0, ...data.flatMap((d) => series.map((s) => d[s.key])));
    const { top, ticks } = scale(most);
    const high = (v: number) => `${(v / top) * 100}%`;
    const middle = (i: number) => ((i + 0.5) / count) * 100;
    // about seven dates along the bottom, the last day always one of them
    const every = Math.max(1, Math.ceil(count / 7));
    const day = at === null ? null : data[at];
    return (
        <div>
            <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1">
                {series.map((s) => (
                    <span key={s.key} className="flex items-center gap-1.5 text-[12px] text-fg-2">
                        <span className="h-2 w-2 rounded-[2px]" style={{ background: s.color }} /> {s.label}
                    </span>
                ))}
            </div>
            <div className="flex gap-2 pt-2 text-[11px] tabular-nums text-fg-3">
                <div className="relative h-[190px] shrink-0" style={{ width: `${Math.max(2, n(top).length)}ch` }} aria-hidden="true">
                    {ticks.map((v) => (
                        <span key={v} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: high(v) }}>
                            {n(v)}
                        </span>
                    ))}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="relative h-[190px]" onMouseLeave={() => setAt(null)}>
                        {ticks.map((v) => (
                            <span key={v} className="absolute inset-x-0 h-px" style={{ bottom: high(v), background: v ? "var(--line)" : "var(--line-strong)" }} />
                        ))}
                        {!columns && (
                            <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                                {series.map((s) => (
                                    <polyline key={s.key} points={data.map((d, i) => `${middle(i)},${100 - (d[s.key] / top) * 100}`).join(" ")} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                                ))}
                            </svg>
                        )}
                        <div className="absolute inset-0 flex">
                            {data.map((d, i) => (
                                <div
                                    key={d.day}
                                    className={cx("flex h-full min-w-0 flex-1 items-end justify-center outline-none", columns && (count > 14 ? "gap-px" : "gap-[2px] px-[1px]"), columns && at === i && "bg-tint/[0.05]")}
                                    // a long range is hundreds of days: too many to tab through
                                    tabIndex={columns ? 0 : -1}
                                    role="img"
                                    aria-label={`${dayLabel(d.day, true)}: ${series.map((s) => `${s.label} ${n(d[s.key])}`).join(", ")}`}
                                    onMouseEnter={() => setAt(i)}
                                    onFocus={() => setAt(i)}
                                    onBlur={() => setAt(null)}
                                >
                                    {columns &&
                                        series.map((s) => (
                                            <span key={s.key} className="min-w-0 max-w-[14px] flex-1 rounded-t-[3px]" style={{ height: high(d[s.key]), minHeight: d[s.key] ? 2 : 0, background: s.color }} />
                                        ))}
                                </div>
                            ))}
                        </div>
                        {!columns && at !== null && <span className="pointer-events-none absolute inset-y-0 w-px" style={{ left: `${middle(at)}%`, background: "var(--line-strong)" }} />}
                        {!most && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-[12.5px]">{empty}</p>}
                        {day && at !== null && (
                            <div className="pointer-events-none absolute top-0 z-10 min-w-[140px] rounded-lg border bg-surface-2 px-3 py-2 text-[12px] shadow-lg" style={{ borderColor: "var(--line-strong)", ...(middle(at) > 50 ? { right: `calc(${100 - middle(at)}% + 10px)` } : { left: `calc(${middle(at)}% + 10px)` }) }}>
                                <p className="mb-1 font-medium text-fg">{dayLabel(day.day, true)}</p>
                                {series.map((s) => (
                                    <p key={s.key} className="flex items-center gap-1.5 text-fg-2">
                                        <span className="h-2 w-2 rounded-[2px]" style={{ background: s.color }} /> {s.label}
                                        <span className="ml-auto pl-3 font-semibold text-fg">{n(day[s.key])}</span>
                                    </p>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="relative mt-2 h-3.5" aria-hidden="true">
                        {data.map((d, i) =>
                            (count - 1 - i) % every === 0 ? (
                                <span key={d.day} className="absolute -translate-x-1/2 whitespace-nowrap leading-none" style={{ left: `${middle(i)}%` }}>
                                    {dayLabel(d.day)}
                                </span>
                            ) : null,
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

/** Counts as a ranked list: the words in full, then the number, its share and a small meter of that share. */
export function Bars({ rows, color }: { rows: { key: string; label: string; note?: string; count: number }[]; color: string }) {
    const total = rows.reduce((a, r) => a + r.count, 0);
    return (
        <ul className="divide-y divide-tint/[0.08]">
            {rows.map((r) => (
                <li key={r.key} className="flex items-start gap-5 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                        <p className="text-[12.5px] leading-snug text-fg">{r.label}</p>
                        {r.note && <p className="mt-1 text-[11.5px] leading-relaxed text-fg-3">{r.note}</p>}
                    </div>
                    <div className="w-[88px] shrink-0">
                        <p className="text-right text-[12.5px] leading-snug tabular-nums text-fg">
                            {n(r.count)} <span className="text-[11px] text-fg-3">{pct(r.count, total)}</span>
                        </p>
                        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-tint/[0.08]" aria-hidden="true">
                            <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${total ? (r.count / total) * 100 : 0}%`, background: color }} />
                        </div>
                    </div>
                </li>
            ))}
        </ul>
    );
}

/** Whether the period before had anything to compare with. */
export const hasActivity = (t: Totals | null | undefined): boolean => Boolean(t && (t.sent || t.failed || t.replied || t.ooo || t.auto));

export function NothingBefore() {
    return (
        <p className="col-span-full border-t border-tint/[0.08] px-4 py-2.5 text-[11.5px] text-fg-3">
            Nothing was sent or received in the period before these dates, so there&apos;s no comparison yet.
        </p>
    );
}
