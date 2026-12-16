"use client";

import { useEffect, useState } from "react";
import { DollarSign, Phone, Receipt } from "lucide-react";
import { Card, StatCard, fmtDate } from "@/components/saas/ui";
import { Pager, usePaged } from "@/components/ui/pager";
import { usd } from "@/lib/voice/setup/cost-estimates";
import type { VoiceCosts } from "@/lib/voice/costs";

const money = (n: number) => (n ? usd(n) : "$0");
const th = "px-3 py-2 font-medium";
const td = "px-3 py-2 tabular-nums";

export function useCosts(url: string | null, pick?: "voice") {
    const [data, setData] = useState<VoiceCosts | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (!url) return;
        let on = true;
        setData(null);
        setError(null);
        fetch(url, { cache: "no-store" })
            .then(async (r) => {
                const d = await r.json();
                if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
                if (on) setData(pick ? d[pick] : d);
            })
            .catch((e) => on && setError(e.message));
        return () => {
            on = false;
        };
    }, [url, pick]);
    return { data, error };
}

/** Real spend of one workspace: totals, cost per agent and per call. Used in the app and in the developer portal. */
export function CostPanel({ url, pick }: { url: string; pick?: "voice" }) {
    const { data: d, error } = useCosts(url, pick);
    const recent = usePaged(d?.recent ?? [], 10, url);

    if (error) return <Card title="Call costs" icon={DollarSign} description={`Could not load costs: ${error}`}>{null}</Card>;
    if (!d) return <p className="py-6 text-center text-[13px] text-fg-3">Loading costs…</p>;
    const t = d.totals;

    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Total call cost" value={money(t.total)} icon={DollarSign} accent="rgb(var(--warning))" hint={`${t.calls} calls · ${t.minutes} minutes`} />
                <StatCard label="Average per call" value={money(t.perCall)} icon={Receipt} accent="#8B5CF6" hint={`${money(t.perMinute)} per talk minute`} />
                <StatCard label="Vapi (AI voice)" value={money(t.vapi)} icon={Phone} accent="#2DD4BF" hint={`AI model ${money(t.parts.model)} · voice ${money(t.parts.voice)}`} />
                <StatCard
                    label="Twilio (phone line)"
                    value={d.twilio.connected ? money(t.twilio) : "—"}
                    icon={Phone}
                    accent="#EF4444"
                    hint={!d.twilio.connected ? "Connect Twilio to see it" : t.numberRent ? `Plus ${money(t.numberRent)} number rent` : `${d.twilio.matched} of ${d.twilio.phoneCalls} phone calls priced`}
                />
            </div>
            <p className="text-[12px] text-fg-3">
                Speech to text {money(t.parts.speechToText)} · in-call AI model {money(t.parts.model)} · voice {money(t.parts.voice)} · Vapi fee {money(t.parts.platform)} · call analysis on your AI key {money(t.ai)}
                {d.aiEstimated ? " (partly estimated)" : ""}. These are charged to you by Vapi, Twilio and your AI provider, not by ScalePods.
                {d.twilio.error ? ` Twilio could not be read: ${d.twilio.error}` : d.twilio.connected && d.twilio.matched < d.twilio.phoneCalls ? " Twilio takes a few minutes to price a new call." : ""}
            </p>

            {d.agents.length > 0 && (
                <Card title="Cost by agent" icon={DollarSign} accent="#8B5CF6">
                    <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="w-full min-w-[640px] text-left text-[12.5px]">
                            <thead className="bg-tint/[0.04] text-fg-2">
                                <tr>{["Agent", "Calls", "Minutes", "Vapi", "Twilio", "AI analysis", "Total", "Per call"].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {d.agents.map((a) => (
                                    <tr key={a.id}>
                                        <td className={`${td} text-fg`}>{a.name}</td>
                                        <td className={td}>{a.calls}</td>
                                        <td className={td}>{a.minutes}</td>
                                        <td className={td}>{money(a.vapi)}</td>
                                        <td className={td}>{money(a.twilio)}</td>
                                        <td className={td}>{money(a.ai)}</td>
                                        <td className={`${td} font-medium text-fg`}>{money(a.total)}</td>
                                        <td className={`${td} font-medium text-fg`}>{money(a.perCall)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </Card>
            )}

            {d.recent.length > 0 && (
                <Card title="Cost per call" description="The latest 50 calls in this period." icon={Receipt} accent="#8B5CF6">
                    <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="w-full min-w-[640px] text-left text-[12.5px]">
                            <thead className="bg-tint/[0.04] text-fg-2">
                                <tr>{["When", "Agent", "Number", "Length", "Vapi", "Twilio", "AI", "Total"].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {recent.rows.map((c) => (
                                    <tr key={c.callId}>
                                        <td className={td}>{fmtDate(c.at)}</td>
                                        <td className={`${td} text-fg`}>{c.agent}{c.test ? " (test)" : ""}</td>
                                        <td className={td}>{c.phone ?? "Browser"}</td>
                                        <td className={td}>{Math.round(c.seconds)}s</td>
                                        <td className={td}>{money(c.vapi)}</td>
                                        <td className={td}>{c.twilio === null ? "—" : money(c.twilio)}</td>
                                        <td className={td}>{money(c.ai)}</td>
                                        <td className={`${td} font-medium text-fg`}>{money(c.total)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {d.recent.length > 10 && <Pager {...recent.pager} className="pt-3" />}
                </Card>
            )}
        </div>
    );
}
