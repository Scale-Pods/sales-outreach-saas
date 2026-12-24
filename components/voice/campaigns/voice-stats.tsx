"use client";

import { Pager, usePaged } from "@/components/ui/pager";
import { pollWhileVisible } from "@/lib/platform/poll-while-visible";
import { useEffect, useState } from "react";
import { CostPanel } from "@/components/voice/costs/cost-panel";
import { BarChart3, Bot, CheckCircle2, Clock, DollarSign, Phone, PhoneMissed, Rocket, Sparkles, Voicemail } from "lucide-react";
import { Button, Card, EmptyState, StatCard } from "@/components/saas/ui";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";

type Group = { name: string; calls: number; connected: number; positive: number; replyTracked: number };
type Stats = {
    totals: { calls: number; connected: number; noAnswer: number; voicemail: number; positive: number; replyTracked: number; avgDuration: number; talkMinutes: number; cost: number };
    live: { active_calls: number; max_concurrent: number; dialed_today: number; due_now: number } | null;
    campaigns: { total: number; active: number };
    agents: { total: number; live: number };
    sentiment: { name: string; value: number }[];
    perDay: { day: string; calls: number; connected: number }[];
    byCampaign: Group[];
    byAgent: Group[];
};

const ACCENT = "#8B5CF6";
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

function Bars({ items }: { items: { name: string; value: number }[] }) {
    const max = Math.max(1, ...items.map((i) => i.value));
    return (
        <div className="space-y-2">
            {items.map((i) => (
                <div key={i.name} className="grid grid-cols-[120px_1fr_44px] items-center gap-3 text-[12.5px]">
                    <span className="truncate capitalize" style={{ color: "var(--text-2)" }}>{i.name.replace(/_/g, " ")}</span>
                    <span className="h-2 rounded-full bg-tint/[0.06]">
                        <span className="block h-2 rounded-full" style={{ width: `${(i.value / max) * 100}%`, background: ACCENT }} />
                    </span>
                    <span className="text-right tabular-nums text-fg">{i.value}</span>
                </div>
            ))}
        </div>
    );
}

/** Real numbers from Supabase (voice_call_log) for Voice → Overview and Voice → Analytics. */
export function VoiceStats({ detailed = false }: { detailed?: boolean }) {
    const { query } = useDateRange();
    const [s, setS] = useState<Stats | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        let live = true;
        const load = () =>
            fetch(`/api/voice/stats?${query}`, { cache: "no-store" })
                .then(async (r) => {
                    const d = await r.json();
                    if (!r.ok) throw new Error(d.error || "Could not load stats");
                    if (live) (setS(d), setError(null));
                })
                .catch((e) => live && setError(e.message));
        load();
        const stop = pollWhileVisible(load, 15000);
        return () => {
            live = false;
            stop();
        };
    }, [query]);

    if (error) return <EmptyState icon={BarChart3} title="Could not load voice stats" description={error} />;
    if (!s) return <p className="py-10 text-center text-[13px]" style={{ color: "var(--text-3)" }}>Loading…</p>;
    const t = s.totals;
    const maxDay = Math.max(1, ...s.perDay.map((d) => d.calls));

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>
                    Live now: <b className="text-fg">{s.live?.active_calls ?? 0}/{s.live?.max_concurrent ?? 4}</b> lines · {s.live?.due_now ?? 0} due · {s.campaigns.active} active campaign{s.campaigns.active === 1 ? "" : "s"} · {s.agents.live} live agent{s.agents.live === 1 ? "" : "s"}
                </p>
                <DateRangePicker />
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Calls placed" value={t.calls} icon={Phone} accent={ACCENT} hint={`${t.talkMinutes} talk minutes`} />
                <StatCard label="Connected" value={t.connected} icon={CheckCircle2} accent="#10B981" hint={`${pct(t.connected, t.calls)} of calls · avg ${t.avgDuration}s`} />
                <StatCard label="Real conversations" value={t.replyTracked} icon={Sparkles} accent="#F59E0B" hint="Contacted · never called again" />
                <StatCard label="Positive" value={t.positive} icon={Sparkles} accent="#DB2777" hint={pct(t.positive, t.connected) + " of connected"} />
                <StatCard label="No answer" value={t.noAnswer} icon={PhoneMissed} accent="#94A3B8" />
                <StatCard label="Voicemail" value={t.voicemail} icon={Voicemail} accent="#3B82F6" />
                <StatCard label="Avg. connected call" value={`${t.avgDuration}s`} icon={Clock} accent="rgb(var(--success))" />
                <StatCard label="Call cost" value={`$${t.cost.toFixed(2)}`} icon={DollarSign} accent="rgb(var(--warning))" />
            </div>

            {t.calls === 0 ? (
                <EmptyState
                    icon={Rocket}
                    title="No calls in this period"
                    description="Launch a campaign (Voice → Campaigns) or place a test call from an agent's last step."
                    action={<Button variant="primary" href="/dashboard/voice/campaigns">Open campaigns</Button>}
                />
            ) : (
                <div className="grid gap-5 lg:grid-cols-2">
                    <Card title="Calls per day" icon={BarChart3} accent={ACCENT} description="Bar = calls placed · green = connected">
                        <div className="flex h-40 items-end gap-1">
                            {s.perDay.slice(-45).map((d) => (
                                <div key={d.day} className="group relative flex flex-1 flex-col justify-end" title={`${d.day}: ${d.calls} calls, ${d.connected} connected`}>
                                    <div className="flex flex-col justify-end rounded-t" style={{ height: `${(d.calls / maxDay) * 140}px`, background: "rgba(167,139,250,0.35)" }}>
                                        <div className="rounded-t" style={{ height: `${(d.connected / Math.max(1, d.calls)) * 100}%`, background: "#10B981" }} />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </Card>
                    <Card title="AI sentiment" icon={Sparkles} accent={ACCENT}>
                        {s.sentiment.length ? <Bars items={s.sentiment} /> : <p className="text-[13px]" style={{ color: "var(--text-3)" }}>No analysed calls yet.</p>}
                    </Card>
                    {detailed && (
                        <>
                            <GroupTable title="By campaign" icon={Rocket} rows={s.byCampaign} />
                            <GroupTable title="By agent" icon={Bot} rows={s.byAgent} />
                        </>
                    )}
                </div>
            )}
            {detailed && (
                <>
                    <h2 className="pt-2 text-[15px] font-semibold text-fg">What calling cost you</h2>
                    <CostPanel url={`/api/voice/costs?${query}`} />
                </>
            )}
        </div>
    );
}

function GroupTable({ title, icon, rows }: { title: string; icon: typeof Rocket; rows: Group[] }) {
    const { rows: shown, pager } = usePaged(rows, 8);
    return (
        <Card title={title} icon={icon} accent={ACCENT} bodyClassName="!px-0">
            <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] text-left text-[12.5px]">
                <thead>
                    <tr className="text-[11px] " style={{ color: "var(--text-3)" }}>
                        <th className="px-5 py-2 font-semibold">Name</th>
                        <th className="px-3 py-2 text-right font-semibold">Calls</th>
                        <th className="px-3 py-2 text-right font-semibold">Connected</th>
                        <th className="px-3 py-2 text-right font-semibold">Positive</th>
                        <th className="px-5 py-2 text-right font-semibold">Real conversations</th>
                    </tr>
                </thead>
                <tbody>
                    {shown.map((r) => (
                        <tr key={r.name} className="border-t" style={{ borderColor: "var(--line)" }}>
                            <td className="truncate px-5 py-2 text-fg">{r.name}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{r.calls}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{r.connected} <span style={{ color: "var(--text-3)" }}>({pct(r.connected, r.calls)})</span></td>
                            <td className="px-3 py-2 text-right tabular-nums">{r.positive}</td>
                            <td className="px-5 py-2 text-right tabular-nums">{r.replyTracked}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            </div>
            <Pager {...pager} className="px-5" />
        </Card>
    );
}
