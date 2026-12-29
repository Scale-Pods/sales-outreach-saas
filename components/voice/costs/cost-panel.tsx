"use client";

import { MaqsamRates } from "./maqsam-rates";
import { useEffect, useState } from "react";
import { DollarSign, Phone, Receipt } from "lucide-react";
import { Card, StatCard, fmtDate } from "@/components/saas/ui";
import { Pager, usePaged } from "@/components/ui/pager";
import { usd } from "@/lib/voice/setup/cost-estimates";
import type { VoiceCosts } from "@/lib/voice/costs";
import { usePersistentState } from "@/lib/saas/store";
import { Input, Field } from "@/components/saas/ui";
import { AED_PER_USD, type MaqsamRate } from "@/lib/voice/costs-shared";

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
    // the wording follows the workspace's setup, for the customer and for the developer portal alike
    const stack = d?.stack ?? "twilio_vapi";
    const dnx = stack === "dialnexa";
    const sip = stack === "maqsam_vapi";
    const line = dnx ? "Dialnexa" : sip ? "Maqsam" : "Twilio";
    const recent = usePaged(d?.recent ?? [], 10, url);

    if (error) return <Card title="Call costs" icon={DollarSign} description={`Could not load costs: ${error}`}>{null}</Card>;
    if (!d) return <p className="py-6 text-center text-[13px] text-fg-3">Loading costs…</p>;
    const t = d.totals;
    const dn = d.dialnexa;
    const inrFmt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
    const mq = d.maqsam;

    return (
        <div className="space-y-5">
            {dn && (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <StatCard label="Wallet balance (live)" value={inrFmt(dn.balanceInr)} icon={DollarSign} accent="#10B981" hint={dn.error ?? "Read from your Dialnexa wallet just now"} />
                    <StatCard label="Spent on calls" value={inrFmt(dn.spentInr)} icon={Receipt} accent="rgb(var(--warning))" hint={`${t.calls} calls · ${t.minutes} minutes in this period`} />
                    <StatCard label="Average per call" value={t.calls ? inrFmt(dn.spentInr / t.calls) : "—"} icon={Phone} accent="#8B5CF6" hint="From Dialnexa's own billing of each call" />
                    <StatCard label="Per talk minute" value={t.minutes ? inrFmt(dn.spentInr / t.minutes) : "—"} icon={Phone} accent="#2DD4BF" hint={dn.pulled ? `${dn.pulled} call${dn.pulled === 1 ? "" : "s"} refreshed from Dialnexa` : "Up to date with Dialnexa"} />
                </div>
            )}
            {mq && <MaqsamCard mq={mq} editable={!pick} />}
            {mq && <MaqsamRates compact />}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Total call cost" value={money(t.total)} icon={DollarSign} accent="rgb(var(--warning))" hint={`${t.calls} calls · ${t.minutes} minutes`} />
                <StatCard label="Average per call" value={money(t.perCall)} icon={Receipt} accent="#8B5CF6" hint={`${money(t.perMinute)} per talk minute`} />
                <StatCard label={dnx ? "Dialnexa (agent and phone line)" : sip ? "AI voice agent" : "Vapi (AI voice)"} value={money(t.vapi)} icon={Phone} accent="#2DD4BF" hint={dnx ? "Billed to your Dialnexa wallet in rupees, shown here in dollars" : `AI model ${money(t.parts.model)} · voice ${money(t.parts.voice)}`} />
                {!dnx && <StatCard
                    label={`${line} (phone line)`}
                    value={sip ? (mq?.perMinuteAed ? money(t.twilio) : "—") : d.twilio.connected ? money(t.twilio) : "—"}
                    icon={Phone}
                    accent="#EF4444"
                    hint={sip ? (mq?.perMinuteAed ? "Estimated from your Maqsam rate" : "Add your Maqsam rate above to estimate it") : !d.twilio.connected ? "Connect Twilio to see it" : t.numberRent ? `Plus ${money(t.numberRent)} number rent` : `${d.twilio.matched} of ${d.twilio.phoneCalls} phone calls priced`}
                />}
            </div>
            <p className="text-[12px] text-fg-3">
                {dnx ? "" : `Speech to text ${money(t.parts.speechToText)} · in-call AI model ${money(t.parts.model)} · voice ${money(t.parts.voice)} · ${sip ? "platform" : "Vapi"} fee ${money(t.parts.platform)} · `}call analysis on your AI key {money(t.ai)}
                {d.aiEstimated ? " (partly estimated)" : ""}. These are charged to you by {dnx ? "Dialnexa" : sip ? "Maqsam and the voice platform" : "Vapi, Twilio"} and your AI provider, not by ScalePods.
                {dnx || sip ? "" : d.twilio.error ? ` Twilio could not be read: ${d.twilio.error}` : d.twilio.connected && d.twilio.matched < d.twilio.phoneCalls ? " Twilio takes a few minutes to price a new call." : ""}
            </p>

            {d.agents.length > 0 && (
                <Card title="Cost by agent" icon={DollarSign} accent="#8B5CF6">
                    <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="w-full min-w-[640px] text-left text-[12.5px]">
                            <thead className="bg-tint/[0.04] text-fg-2">
                                <tr>{(dnx ? ["Agent", "Calls", "Minutes", "Dialnexa", "AI analysis", "Total", "Per call"] : ["Agent", "Calls", "Minutes", sip ? "AI voice" : "Vapi", line, "AI analysis", "Total", "Per call"]).map((h) => <th key={h} className={th}>{h}</th>)}</tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {d.agents.map((a) => (
                                    <tr key={a.id}>
                                        <td className={`${td} text-fg`}>{a.name}</td>
                                        <td className={td}>{a.calls}</td>
                                        <td className={td}>{a.minutes}</td>
                                        <td className={td}>{money(a.vapi)}</td>
                                        {!dnx && <td className={td}>{sip && !mq?.perMinuteAed ? "—" : money(a.twilio)}</td>}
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
                                <tr>{(dnx ? ["When", "Agent", "Number", "Length", "Dialnexa (₹)", "Dialnexa ($)", "AI", "Total"] : ["When", "Agent", "Number", "Length", sip ? "AI voice" : "Vapi", line, "AI", "Total"]).map((h) => <th key={h} className={th}>{h}</th>)}</tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {recent.rows.map((c) => (
                                    <tr key={c.callId}>
                                        <td className={td}>{fmtDate(c.at)}</td>
                                        <td className={`${td} text-fg`}>{c.agent}{c.test ? " (test)" : ""}</td>
                                        <td className={td}>{c.phone ?? "Browser"}</td>
                                        <td className={td}>{Math.round(c.seconds)}s</td>
                                        {dnx && <td className={td}>{inrFmt(c.inr)}</td>}
                                        <td className={td}>{money(c.vapi)}</td>
                                        {!dnx && <td className={td}>{c.twilio === null ? "—" : money(c.twilio)}</td>}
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

/** Maqsam has no billing API for other apps, so the phone line is estimated from the rate on the customer's contract. */
function MaqsamCard({ mq, editable }: { mq: MaqsamRate & { estimatedMinutes: number; estimatedUsd?: number; matchedCalls?: number }; editable: boolean }) {
    const [rate, patch] = usePersistentState<MaqsamRate>("voice.maqsam_rate", { perMinuteAed: null, monthlyRentAed: null });
    const [text, setText] = useState<{ m: string; r: string } | null>(null);
    const m = text?.m ?? String(rate.perMinuteAed ?? mq.perMinuteAed ?? "");
    const r = text?.r ?? String(rate.monthlyRentAed ?? mq.monthlyRentAed ?? "");
    const save = () => patch({ perMinuteAed: Number(m) > 0 ? Number(m) : null, monthlyRentAed: Number(r) > 0 ? Number(r) : null });
    const aed = (n: number) => `AED ${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
    return (
        <Card title="Maqsam phone line" description="Maqsam does not share its bill with other apps, so this is an estimate. Each call is priced from the Maqsam rate table below by the country dialled. Your own rate per minute is used for numbers the table does not list. Vapi's part is measured." icon={Phone} accent="#60A5FA">
            <div className="grid gap-4 md:grid-cols-[1fr_1fr_1.2fr]">
                {editable ? (
                    <>
                        <Field label="Rate per minute (AED)">
                            <Input inputMode="decimal" value={m} onChange={(e) => setText({ m: e.target.value, r })} onBlur={save} placeholder="e.g. 0.12" />
                        </Field>
                        <Field label="Number rent per month (AED)">
                            <Input inputMode="decimal" value={r} onChange={(e) => setText({ m, r: e.target.value })} onBlur={save} placeholder="e.g. 45" />
                        </Field>
                    </>
                ) : (
                    <>
                        <div><p className="text-[12px] text-fg-3">Rate per minute</p><p className="text-[14px] font-semibold text-fg">{mq.perMinuteAed ? aed(mq.perMinuteAed) : "Not set by the customer"}</p></div>
                        <div><p className="text-[12px] text-fg-3">Number rent per month</p><p className="text-[14px] font-semibold text-fg">{mq.monthlyRentAed ? aed(mq.monthlyRentAed) : "Not set"}</p></div>
                    </>
                )}
                <div className="glass-inset rounded-xl p-3 text-[13px]">
                    <p className="text-fg-3">Estimated line cost in this period</p>
                    <p className="text-[18px] font-semibold text-fg">{mq.estimatedUsd ? `$${mq.estimatedUsd.toFixed(2)} · ${aed(mq.estimatedUsd * AED_PER_USD)}` : mq.perMinuteAed ? `${aed(mq.estimatedMinutes * mq.perMinuteAed)} · $${(mq.estimatedMinutes * mq.perMinuteAed / AED_PER_USD).toFixed(2)}` : "—"}</p>
                    <p className="text-[11.5px] text-fg-3">{mq.estimatedMinutes} talk minutes{mq.matchedCalls ? `, ${mq.matchedCalls} priced from the rate table` : ""}{mq.monthlyRentAed ? `, plus ${aed(mq.monthlyRentAed)} rent each month` : ""}. Dollars at {AED_PER_USD} AED.</p>
                </div>
            </div>
        </Card>
    );
}
