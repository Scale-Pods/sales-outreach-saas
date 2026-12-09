"use client";

import { useState } from "react";
import { Calculator } from "lucide-react";
import { Input, Select } from "@/components/saas/ui";
import { TWILIO_NUMBER_PER_MONTH, TWILIO_PER_MIN, VAPI_PER_MIN, analysisCostPerCall, usd } from "@/lib/voice/setup/cost-estimates";

/**
 * "What will this cost me?" — a rough monthly estimate for the keys the customer connects.
 * focus = which provider's line to highlight (the card it sits in). Everything is paid to the
 * providers directly; these are planning numbers, not quotes.
 */
export function CostEstimate({ focus, aiModel }: { focus: "vapi" | "twilio" | "ai"; aiModel?: string }) {
    const [calls, setCalls] = useState(1000);
    const [minutes, setMinutes] = useState(2);
    const [dest, setDest] = useState("IN");
    const answered = Math.round(calls * 0.4); // typically ~40% of dials connect
    const talk = answered * minutes;
    const twRate = TWILIO_PER_MIN.find((d) => d.code === dest)?.perMin ?? 0.03;
    const vapiLow = talk * VAPI_PER_MIN.low;
    const vapiHigh = talk * VAPI_PER_MIN.high;
    // Twilio bills ring time on answered calls and a few seconds on unanswered ones too
    const twilio = (talk + (calls - answered) * 0.25) * twRate + TWILIO_NUMBER_PER_MONTH;
    const perCall = aiModel ? analysisCostPerCall(aiModel) : analysisCostPerCall("claude-sonnet-5-5");
    const ai = perCall !== null ? answered * perCall : null;
    const totalLow = vapiLow + twilio + (ai ?? 0);
    const totalHigh = vapiHigh + twilio + (ai ?? 0);

    const row = (k: "vapi" | "twilio" | "ai", label: string, value: string, hint: string) => (
        <div className="flex items-start justify-between gap-3 rounded-lg px-2.5 py-1.5" style={focus === k ? { background: "rgba(167,139,250,0.12)", boxShadow: "inset 0 0 0 1px rgba(167,139,250,0.35)" } : undefined}>
            <div className="min-w-0">
                <p className="text-[12.5px] font-medium text-white">{label}</p>
                <p className="text-[11px]" style={{ color: "var(--text-3)" }}>{hint}</p>
            </div>
            <p className="shrink-0 text-[12.5px] font-semibold text-white">{value}</p>
        </div>
    );

    return (
        <div className="glass-inset rounded-xl p-3.5">
            <p className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-white">
                <Calculator size={14} style={{ color: "#C4B5FD" }} /> Rough monthly cost
            </p>
            <div className="mb-3 grid grid-cols-3 gap-2">
                <label className="text-[11px]" style={{ color: "var(--text-3)" }}>
                    Calls / month
                    <Input type="number" min={0} max={1_000_000} value={calls} onChange={(e) => setCalls(Math.max(0, Math.min(1_000_000, Number(e.target.value) || 0)))} />
                </label>
                <label className="text-[11px]" style={{ color: "var(--text-3)" }}>
                    Avg. talk (min)
                    <Input type="number" min={0.5} max={30} step={0.5} value={minutes} onChange={(e) => setMinutes(Math.max(0.5, Math.min(30, Number(e.target.value) || 1)))} />
                </label>
                <label className="text-[11px]" style={{ color: "var(--text-3)" }}>
                    Calling
                    <Select value={dest} onChange={(e) => setDest(e.target.value)} options={TWILIO_PER_MIN.map((d) => ({ value: d.code, label: d.name }))} />
                </label>
            </div>
            <div className="space-y-1">
                {row("vapi", "Vapi (AI voice)", `${usd(vapiLow)}–${usd(vapiHigh)}`, `${usd(VAPI_PER_MIN.low)}–${usd(VAPI_PER_MIN.high)} per talk minute · ~${talk.toLocaleString()} min`)}
                {row("twilio", "Twilio (phone line)", usd(twilio), `~${usd(twRate)}/min to ${TWILIO_PER_MIN.find((d) => d.code === dest)?.name} + ${usd(TWILIO_NUMBER_PER_MONTH)}/month number`)}
                {row("ai", "AI key (call analysis)", ai === null ? "—" : usd(ai), perCall === null ? "Price unknown for this model" : `~${usd(perCall)} per answered call · voicemails & no-answers are free`)}
            </div>
            <div className="mt-2 flex items-center justify-between border-t pt-2" style={{ borderColor: "var(--line)" }}>
                <p className="text-[12px]" style={{ color: "var(--text-2)" }}>Total, paid to the providers</p>
                <p className="text-[13.5px] font-semibold text-white">
                    {usd(totalLow)}–{usd(totalHigh)}
                </p>
            </div>
            <p className="mt-1.5 text-[10.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                Estimate only: assumes ~40% of dials connect. Real prices depend on your voice, model and destination; check each provider&apos;s pricing page.
            </p>
        </div>
    );
}
