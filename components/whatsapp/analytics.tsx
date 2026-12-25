"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDownRight, ArrowUpRight, BarChart2, RefreshCw, TriangleAlert } from "lucide-react";
import { Button, Callout, Card, EmptyState, Page, PageHeader, Select, Tabs, cx } from "@/components/saas/ui";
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
const dayLabel = (d: string, long = false) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC", ...(long ? { weekday: "short" } : {}) });

// a set of colors that stays apart for color-blind readers, in both themes
export const COLORS = `
.wa-viz { --v-sent: #257de0; --v-read: #f47230; --v-delivered: #00b894; --v-replied: #6a4ce2; --v-positive: #008a17; }
.dark .wa-viz { --v-sent: #338ced; --v-read: #e76624; --v-delivered: #00a888; --v-replied: #9887ef; --v-positive: #0aac23; }`;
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

    return (
        <Page>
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
                <Card>
                    <EmptyState icon={BarChart2} title="Nothing sent in these dates" description="Numbers show here once a WhatsApp campaign sends. Try other dates or another campaign." />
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
                    <div className="glass grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg px-1 py-1 lg:grid-cols-4">
                        <Tile label="Sent" value={n(t.sent)} now={t.sent} before={p?.sent} />
                        <Tile label="Delivered" value={pct(t.delivered, t.sent)} detail={n(t.delivered)} now={t.delivered} before={p?.delivered} />
                        <Tile label="Read" value={pct(t.read, t.sent)} detail={n(t.read)} now={t.read} before={p?.read} hint="Some people turn off read receipts, so the real number can be higher." />
                        <Tile label="Failed" value={pct(t.failed, t.sent + t.failed)} detail={n(t.failed)} now={t.failed} before={p?.failed} lowerIsBetter />
                        <Tile label="Replies" value={pct(t.replied, t.sent)} detail={n(t.replied)} now={t.replied} before={p?.replied} hint="People who wrote back, each counted once. Automated messages are counted apart." />
                        <Tile label="Positive replies" value={n(t.positive)} detail={t.replied ? `${pct(t.positive, t.replied)} of replies` : undefined} now={t.positive} before={p?.positive} hint="Interested, or wants to book." />
                        <Tile label="Booking interest" value={n(t.booking)} now={t.booking} before={p?.booking} hint="Asked for a call, a meeting, a demo or a time." />
                        <Tile label="Automated" value={n(t.ooo + t.auto)} detail={t.ooo || t.auto ? `${n(t.ooo)} out of office, ${n(t.auto)} auto replies` : undefined} now={t.ooo + t.auto} before={p ? p.ooo + p.auto : undefined} neutral />
                    </div>

                    <div className="grid gap-5 lg:grid-cols-2">
                        <Card title="Messages by day">
                            <Trend data={data.days} series={SENDS} />
                        </Card>
                        <Card title="Replies by day">
                            <Trend data={data.days} series={REPLIES} />
                        </Card>
                    </div>

                    <div className="grid gap-5 lg:grid-cols-2">
                        <Card title="Why messages failed" description="What Meta answered, most common first.">
                            {data.failures.length ? (
                                <Bars rows={data.failures.map((f) => ({ key: `${f.category}:${f.reason}`, label: f.reason, note: f.guidance, count: f.count }))} color="var(--v-sent)" />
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
                        <Card title="What people said" description="Each person once, sorted by the AI when their message came in.">
                            {data.groups.length ? (
                                <Bars rows={[...data.groups].sort((a, b) => b.count - a.count).map((g) => ({ key: g.group, label: REPLY_LABEL[g.group], count: g.count }))} color="var(--v-replied)" />
                            ) : (
                                <p className="text-[13px] text-fg-3">No replies in these dates.</p>
                            )}
                            <Link href="/dashboard/whatsapp/messages" className="mt-4 inline-block text-[12.5px] font-medium text-fg-2 underline-offset-2 hover:underline">
                                Open the conversations
                            </Link>
                        </Card>
                    </div>

                    <Card title="Breakdown">
                        <Tabs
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
                                <thead className="sticky top-0 bg-surface">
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
            <p className={cx("mt-1 flex items-center gap-0.5 text-[11.5px] tabular-nums", change === null || change === 0 || neutral ? "text-fg-3" : good ? "text-success" : "text-danger")}>
                {change === null ? (
                    before === 0 && now > 0 ? "None in the period before" : " "
                ) : change === 0 ? (
                    "Same as before"
                ) : (
                    <>
                        {change > 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                        {Math.abs(change)}% {change > 0 ? "more" : "fewer"} than before
                    </>
                )}
            </p>
        </div>
    );
}

export function Trend({ data, series }: { data: Answer["days"]; series: Series[] }) {
    return (
        <div>
            <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1">
                {series.map((s) => (
                    <span key={s.key} className="flex items-center gap-1.5 text-[12px] text-fg-2">
                        <span className="h-2 w-2 rounded-full" style={{ background: s.color }} /> {s.label}
                    </span>
                ))}
            </div>
            <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                        <CartesianGrid stroke="var(--line)" vertical={false} />
                        <XAxis dataKey="day" tickFormatter={(d: string) => dayLabel(d)} tick={{ fill: "rgb(var(--fg-3))", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={28} />
                        <YAxis tick={{ fill: "rgb(var(--fg-3))", fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                        <Tooltip
                            labelFormatter={(d) => dayLabel(String(d), true)}
                            contentStyle={{ backgroundColor: "rgb(var(--surface-2))", border: "1px solid var(--line-strong)", borderRadius: 10, fontSize: 12, color: "rgb(var(--fg))" }}
                            itemStyle={{ color: "rgb(var(--fg))" }}
                            cursor={{ stroke: "var(--line-strong)" }}
                        />
                        {series.map((s) => (
                            <Area key={s.key} type="linear" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} fill={s.color} fillOpacity={0.06} dot={data.length === 1 ? { r: 4, fill: s.color } : false} activeDot={{ r: 4, fill: s.color, stroke: "rgb(var(--surface))", strokeWidth: 2 }} isAnimationActive={false} />
                        ))}
                    </AreaChart>
                </ResponsiveContainer>
            </div>
        </div>
    );
}

/** Counts as bars, each with its own name and number beside it. */
export function Bars({ rows, color }: { rows: { key: string; label: string; note?: string; count: number }[]; color: string }) {
    const top = Math.max(...rows.map((r) => r.count), 1);
    const total = rows.reduce((a, r) => a + r.count, 0);
    return (
        <ul className="space-y-3">
            {rows.map((r) => (
                <li key={r.key}>
                    <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
                        <span className="min-w-0 text-fg">{r.label}</span>
                        <span className="shrink-0 tabular-nums text-fg">
                            {n(r.count)} <span className="text-[11px] text-fg-3">{pct(r.count, total)}</span>
                        </span>
                    </div>
                    <div className="mt-1 h-2 w-full">
                        <div className="h-full rounded-r-[4px] transition-[width] duration-300" style={{ width: `${Math.max(1, (r.count / top) * 100)}%`, background: color }} />
                    </div>
                    {r.note && <p className="mt-1 text-[11.5px] text-fg-3">{r.note}</p>}
                </li>
            ))}
        </ul>
    );
}
