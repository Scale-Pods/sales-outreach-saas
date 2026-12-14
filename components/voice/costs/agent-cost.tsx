"use client";

import { useState } from "react";
import { Receipt, RefreshCw } from "lucide-react";
import { Button, Card, fmtDate } from "@/components/saas/ui";
import { TWILIO_PER_MIN, VAPI_PER_MIN, analysisCostPerCall, usd } from "@/lib/voice/setup/cost-estimates";
import { useCosts } from "./cost-panel";

const money = (n: number) => (n ? usd(n) : "$0");

/** What one call by this agent costs: from its real calls, or a planning estimate before the first one. */
export function AgentCost({ agentId }: { agentId: string }) {
    const [round, setRound] = useState(0);
    const { data: d, error } = useCosts(`/api/voice/costs?range=all&agent=${agentId}&r=${round}`);
    const t = d?.totals;
    const last = d?.recent[0];
    const india = TWILIO_PER_MIN.find((x) => x.code === "IN")!.perMin;
    const ai = analysisCostPerCall("claude-sonnet-5-5") ?? 0;

    const item = (label: string, value: string) => (
        <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="text-fg-2">{label}</span>
            <span className="font-medium tabular-nums text-fg">{value}</span>
        </div>
    );

    return (
        <Card title="Cost of this agent" description="What one call costs you at Vapi, Twilio and your AI provider." icon={Receipt} accent="#8B5CF6">
            {error ? (
                <p className="text-[13px] text-fg-3">Could not load costs: {error}</p>
            ) : !d || !t ? (
                <p className="text-[13px] text-fg-3">Loading…</p>
            ) : t.calls === 0 ? (
                <div className="space-y-2">
                    <p className="text-[13px] text-fg-2">
                        No calls yet, so this is an estimate for a 2-minute call to India: <b className="text-fg">{usd(2 * VAPI_PER_MIN.low + 2 * india + ai)} to {usd(2 * VAPI_PER_MIN.high + 2 * india + ai)}</b>. Place a test call to see the real figure.
                    </p>
                    <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => setRound(round + 1)}>Refresh</Button>
                </div>
            ) : (
                <div className="space-y-3">
                    <p className="text-[13px] text-fg-2">
                        Average per call <b className="text-[18px] tabular-nums text-fg">{money(t.perCall)}</b> · {money(t.perMinute)} per talk minute, from {t.calls} call{t.calls === 1 ? "" : "s"}
                    </p>
                    {last && (
                        <div className="glass-inset space-y-1 rounded-xl p-3">
                            <p className="text-[12px] font-semibold text-fg">Last call · {fmtDate(last.at)} · {Math.round(last.seconds)}s{last.test ? " · test" : ""}</p>
                            {item("Vapi (AI voice)", money(last.vapi))}
                            {item("Twilio (phone line)", last.twilio === null ? (last.phone ? "Not priced yet" : "No phone line") : money(last.twilio))}
                            {item("Call analysis (your AI key)", money(last.ai))}
                            <div className="border-t border-line pt-1">{item("Total", money(last.total))}</div>
                        </div>
                    )}
                    <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => setRound(round + 1)}>Refresh</Button>
                    <p className="text-[11px] text-fg-3">A new call shows here about a minute after it ends; Twilio can take a few minutes more to price it.</p>
                </div>
            )}
        </Card>
    );
}
