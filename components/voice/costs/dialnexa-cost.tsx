"use client";

import { useEffect, useState } from "react";
import { Receipt } from "lucide-react";
import { Card } from "@/components/saas/ui";
import { usd } from "@/lib/voice/setup/cost-estimates";
import { useCosts } from "./cost-panel";
import { useDialnexaRates } from "@/lib/voice/dialnexa/use-rates";
import { inrRate } from "@/lib/voice/dialnexa/rates-shared";

/** Dialnexa bills in rupees; calls are stored in dollars at this rate (the server's DIALNEXA_INR_PER_USD, 85 unless changed). */
const INR_PER_USD = 85;
const COUNTRY: Record<string, string> = { IN: "India", US: "United States", GB: "United Kingdom", CA: "Canada", AU: "Australia", AE: "UAE", SG: "Singapore" };
const inr = (n: number) => `₹${n.toFixed(n < 10 ? 2 : 1)}`;

/** What one minute of this agent costs on Dialnexa: measured from its real calls (agent, voice and phone line are one bill). */
export function DialnexaCost({ agentId }: { agentId: string }) {
    const plan = useDialnexaRates();
    const [round, setRound] = useState(0);
    useEffect(() => {
        const t = setInterval(() => !document.hidden && setRound((r) => r + 1), 30_000); // follows new calls
        return () => clearInterval(t);
    }, []);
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
                        <div className="flex items-center justify-between gap-3 text-[13px] font-semibold">
                            <span className="text-fg">Rate on your plan</span>
                            <span className="font-medium tabular-nums text-fg">
                                {inrRate(plan.perMinuteInr)} <span className="text-fg-3">· {usd(plan.perMinuteInr / INR_PER_USD)}</span>
                            </span>
                        </div>
                        {perMin !== null && t ? (
                            <>
                                {row(`Measured average over ${t.calls} call${t.calls === 1 ? "" : "s"}`, perMin)}
                                {lastPerMin !== null && row(`Last call · ${Math.round(last!.seconds)}s`, lastPerMin)}
                            </>
                        ) : (
                            <p className="text-[12.5px] leading-relaxed text-fg-3">After your first call, the real cost per minute from your Dialnexa wallet shows here too.</p>
                        )}
                    </div>
                    <p className="mt-1.5 text-[11px] text-fg-3">Dialnexa charges your wallet in rupees. Dollars use ₹{INR_PER_USD} to the dollar.</p>
                </div>
                <div>
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-fg-3">Dialnexa · rates on your plan</p>
                    <div className="glass-inset space-y-1.5 rounded-xl p-3">
                        <div className="flex items-center justify-between gap-3 text-[13px]">
                            <span className="text-fg-2">Calling, per minute (agent, voice and phone line)</span>
                            <span className="font-medium tabular-nums text-fg">{inrRate(plan.perMinuteInr)}</span>
                        </div>
                        {Object.entries(plan.rentByCountry ?? {}).map(([iso, n]) => (
                            <div key={iso} className="flex items-center justify-between gap-3 text-[13px]">
                                <span className="text-fg-2">Phone number rent, per month · {COUNTRY[iso] ?? iso}</span>
                                <span className="font-medium tabular-nums text-fg">{inrRate(n)}</span>
                            </div>
                        ))}
                    </div>
                    <p className="mt-1.5 text-[11px] text-fg-3">These are the rates on your Dialnexa plan, kept up to date by ScalePods. What Dialnexa actually charged your wallet for each call shows above and in Costs.</p>
                </div>
                <div>
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-fg-3">Also on your Dialnexa bill</p>
                    <div className="glass-inset space-y-1 rounded-xl p-3 text-[12.5px] leading-relaxed text-fg-2">
                        <p>Phone number rent, billed monthly. The rate was shown before you bought the number.</p>
                        <p>Call analysis runs on your own AI key, so its cost is on that key&apos;s bill.</p>
                    </div>
                </div>
            </div>
        </Card>
    );
}
