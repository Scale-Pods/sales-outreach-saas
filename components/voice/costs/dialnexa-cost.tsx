"use client";

import { useEffect, useState } from "react";
import { Receipt } from "lucide-react";
import { Card, Field, Select } from "@/components/saas/ui";
import { usd } from "@/lib/voice/setup/cost-estimates";
import { useCosts } from "./cost-panel";

/** Dialnexa bills in rupees; calls are stored in dollars at this rate (the server's DIALNEXA_INR_PER_USD, 85 unless changed). */
const INR_PER_USD = 85;
const inr = (n: number) => `₹${n.toFixed(n < 10 ? 2 : 1)}`;

/** What one minute of this agent costs on Dialnexa: measured from its real calls (agent, voice and phone line are one bill). */
export function DialnexaCost({ agentId }: { agentId: string }) {
    const [round, setRound] = useState(0);
    useEffect(() => {
        const t = setInterval(() => !document.hidden && setRound((r) => r + 1), 30_000); // follows new calls
        return () => clearInterval(t);
    }, []);
    // telephony: Dialnexa's reference number rental by country (a purchase is charged the rate in the account's billing plan)
    const [countries, setCountries] = useState<{ iso: string; name: string; rental?: string | null }[]>([]);
    const [iso, setIso] = useState("IN");
    useEffect(() => {
        fetch("/api/voice/dialnexa/numbers/search", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => Array.isArray(j?.countries) && setCountries(j.countries))
            .catch(() => undefined);
    }, []);
    const place = countries.find((c) => c.iso === iso) ?? countries[0];
    const { data: d } = useCosts(`/api/voice/costs?range=all&agent=${agentId}&r=${round}`);
    const t = d?.totals;
    const last = d?.recent[0];
    const mins = t?.minutes ?? 0;
    const perMin = t && t.calls > 0 && mins > 0 ? t.vapi / mins : null; // "vapi" holds the call cost of whichever voice provider ran the call
    const lastPerMin = last && last.seconds >= 5 ? last.vapi / (last.seconds / 60) : null;

    const row = (label: string, usdValue: number, bold = false) => (
        <div className={`flex items-center justify-between gap-3 text-[13px] ${bold ? "border-t border-line pt-1.5 font-semibold" : ""}`}>
            <span className={bold ? "text-fg" : "text-fg-2"}>{label}</span>
            <span className="font-medium tabular-nums text-fg">
                {inr(usdValue * INR_PER_USD)} <span className="text-fg-3">· {usd(usdValue)}</span>
            </span>
        </div>
    );

    return (
        <Card title="Cost of this agent" description="What a minute of calling costs you on Dialnexa. One wallet pays for the agent, the voice and the phone line." icon={Receipt} accent="#8B5CF6">
            <div className="space-y-3">
                <div>
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-fg-3">Dialnexa · per minute</p>
                    <div className="glass-inset space-y-1.5 rounded-xl p-3">
                        {perMin !== null && t ? (
                            <>
                                {row(`Average over ${t.calls} call${t.calls === 1 ? "" : "s"}`, perMin, true)}
                                {lastPerMin !== null && row(`Last call · ${Math.round(last!.seconds)}s`, lastPerMin)}
                            </>
                        ) : (
                            <p className="text-[13px] leading-relaxed text-fg-2">Not measured yet. Place a test call and the exact cost per minute appears here, taken from what Dialnexa charged your wallet.</p>
                        )}
                    </div>
                    <p className="mt-1.5 text-[11px] text-fg-3">Dialnexa charges your wallet in rupees at your plan&apos;s rate. Dollars use ₹{INR_PER_USD} to the dollar.</p>
                </div>
                <div>
                    <div className="mb-1.5 flex items-end justify-between gap-3">
                        <p className="text-[12px] font-semibold uppercase tracking-wide text-fg-3">Dialnexa · phone number</p>
                        {countries.length > 0 && (
                            <Field label="Number in" className="w-52">
                                <Select value={place?.iso ?? iso} onChange={(e) => setIso(e.target.value)} options={countries.map((c) => ({ value: c.iso, label: c.name }))} />
                            </Field>
                        )}
                    </div>
                    <div className="glass-inset space-y-1.5 rounded-xl p-3">
                        <div className="flex items-center justify-between gap-3 text-[13px]">
                            <span className="text-fg-2">Number rental per month{place ? ` · ${place.name}` : ""}</span>
                            <span className="font-medium tabular-nums text-fg">{place?.rental ? `about ${place.rental} (reference)` : "see your plan"}</span>
                        </div>
                        <div className="flex items-center justify-between gap-3 text-[13px]">
                            <span className="text-fg-2">Calls, telephony included</span>
                            <span className="font-medium tabular-nums text-fg">{perMin !== null ? `${inr(perMin * INR_PER_USD)} / min measured` : "measured after a test call"}</span>
                        </div>
                    </div>
                    <p className="mt-1.5 text-[11px] text-fg-3">Dialnexa lists a reference rental per country. What it charges is the rental rate in your Dialnexa billing plan, in rupees, and each number shows its list rate before you buy. Dialnexa publishes no per-minute rate in advance, so the call figure above is measured from your real calls.</p>
                </div>
                <div>
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-fg-3">Also on your Dialnexa bill</p>
                    <div className="glass-inset space-y-1 rounded-xl p-3 text-[12.5px] leading-relaxed text-fg-2">
                        <p>Phone number rent, billed monthly. The rate was shown before you bought the number.</p>
                        <p>Calls are not billed by Vapi or Twilio. You need neither account.</p>
                        <p>Call analysis runs on your own AI key, so its cost is on that key&apos;s bill.</p>
                    </div>
                </div>
            </div>
        </Card>
    );
}
