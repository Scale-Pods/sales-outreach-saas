"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Calculator, Lock } from "lucide-react";
import { Input, Select } from "@/components/saas/ui";
import { useDialnexaRates } from "@/lib/voice/dialnexa/use-rates";
import { inrRate, rentFor } from "@/lib/voice/dialnexa/rates-shared";
import { useVoiceProfile } from "@/lib/voice/use-profile";
import { AED_PER_USD, MAQSAM_CONNECT_USD } from "@/lib/voice/maqsam/rates-shared";
import { AI_MODEL_PRICES, TWILIO_NUMBER_PER_MONTH, TWILIO_PER_MIN, VAPI_PER_MIN, analysisCostPerCall, usd } from "@/lib/voice/setup/cost-estimates";

export type CostStage = "vapi" | "twilio" | "ai";
const ORDER: CostStage[] = ["vapi", "twilio", "ai"];
const DEFAULT_MODEL = "claude-sonnet-5-5";
/** typically ~40% of dials connect */
const ANSWER_RATE = 0.4;

/* The numbers typed at one step carry over to the next (kept in memory for this visit only). */
type Inputs = { calls: string; minutes: string; dest: string };
let inputs: Inputs = { calls: "1000", minutes: "2", dest: "IN" };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
function setInputs(patch: Partial<Inputs>) {
    inputs = { ...inputs, ...patch };
    listeners.forEach((l) => l());
}
const useInputs = () => useSyncExternalStore(subscribe, () => inputs, () => inputs);

/**
 * "What will this cost me?" built up in stages: the Vapi step shows Vapi, the Twilio step adds the
 * phone line, the AI key step adds call analysis, a per-model comparison and the full total.
 * Everything is paid to the providers directly; these are planning numbers, not quotes.
 */
function CostEstimateInner({ stage, aiModel, onPickModel }: { stage: CostStage; aiModel?: string; onPickModel?: (model: string) => void }) {
    const v = useInputs();
    const { stack } = useVoiceProfile();
    const dialnexa = stack === "dialnexa";
    const maqsam = stack === "maqsam_vapi";
    // Maqsam: its own rate card by country (what it charges per minute), plus the connect fee
    const [mq, setMq] = useState<{ currency: "USD" | "AED"; countries: { country: string; min: number; max: number }[] } | null>(null);
    useEffect(() => {
        if (!maqsam) return;
        fetch("/api/voice/maqsam/rates", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => j?.countries && setMq({ currency: j.currency, countries: j.countries }))
            .catch(() => undefined);
    }, [maqsam]);
    const calls = Math.max(0, Math.min(1_000_000, Number(v.calls) || 0));
    const minutes = Math.max(0, Math.min(30, Number(v.minutes) || 0));
    const answered = Math.round(calls * ANSWER_RATE);
    const talk = answered * minutes;
    const place = TWILIO_PER_MIN.find((d) => d.code === v.dest) ?? TWILIO_PER_MIN[0];
    const vapiLow = talk * VAPI_PER_MIN.low;
    const vapiHigh = talk * VAPI_PER_MIN.high;
    // Twilio bills ring time on answered calls and a few seconds on unanswered ones too
    const twilio = (talk + (calls - answered) * 0.25) * place.perMin + TWILIO_NUMBER_PER_MONTH;
    const perCall = analysisCostPerCall(aiModel || DEFAULT_MODEL);
    const ai = perCall !== null ? answered * perCall : null;

    const unlocked = (s: CostStage) => ORDER.indexOf(s) <= ORDER.indexOf(stage);
    const toUsd = (n: number) => (mq?.currency === "AED" ? n / AED_PER_USD : n);
    const mqLine = mq?.countries.find((c) => c.country.toLowerCase() === place.name.toLowerCase()) ?? null;
    const mqLow = mqLine ? toUsd(mqLine.min) + MAQSAM_CONNECT_USD : null;
    const mqHigh = mqLine ? toUsd(mqLine.max) + MAQSAM_CONNECT_USD : null;
    // Dialnexa bills agent, calls and number from one rupee wallet (no Vapi, no Twilio) and publishes no per-minute rate
    const lineLow = dialnexa ? 0 : vapiLow;
    const lineHigh = dialnexa ? 0 : vapiHigh;
    const phoneLow = dialnexa ? 0 : maqsam ? talk * (mqLow ?? MAQSAM_CONNECT_USD) : twilio;
    const phoneHigh = dialnexa ? 0 : maqsam ? talk * (mqHigh ?? MAQSAM_CONNECT_USD) : twilio;
    const totalLow = lineLow + (unlocked("twilio") ? phoneLow : 0) + (unlocked("ai") ? (ai ?? 0) : 0);
    const totalHigh = lineHigh + (unlocked("twilio") ? phoneHigh : 0) + (unlocked("ai") ? (ai ?? 0) : 0);

    const row = (k: CostStage, label: string, value: string, hint: string, lockedHint: string) =>
        unlocked(k) ? (
            <div className={`flex items-start justify-between gap-3 rounded-lg border px-2.5 py-1.5 ${stage === k ? "border-brand/40 bg-brand/10" : "border-transparent"}`}>
                <div className="min-w-0">
                    <p className="text-[12.5px] font-medium text-fg">{label}</p>
                    <p className="text-[11px] text-fg-3">{hint}</p>
                </div>
                <p className="shrink-0 text-[12.5px] font-semibold tabular-nums text-fg">{value}</p>
            </div>
        ) : (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-fg-4">
                <p className="text-[12px]">{label}</p>
                <p className="flex items-center gap-1 text-[11px]">
                    <Lock size={11} /> {lockedHint}
                </p>
            </div>
        );

    return (
        <div className="glass-inset rounded-xl p-3.5">
            <p className="mb-2 flex items-center justify-between gap-2 text-[12.5px] font-semibold text-fg">
                <span className="flex items-center gap-1.5">
                    <Calculator size={14} className="text-brand" /> Rough monthly cost
                </span>
                <span className="text-[11px] font-medium text-fg-3">
                    {ORDER.indexOf(stage) + 1} of {ORDER.length} costs added
                </span>
            </p>
            <div className={`mb-3 grid gap-2 ${unlocked("twilio") && !dialnexa ? "grid-cols-3" : "grid-cols-2"}`}>
                <label className="text-[11px] text-fg-3">
                    Calls per month
                    <Input type="number" inputMode="numeric" value={v.calls} onChange={(e) => setInputs({ calls: e.target.value })} />
                </label>
                <label className="text-[11px] text-fg-3">
                    Average talk (minutes)
                    <Input type="number" inputMode="decimal" value={v.minutes} onChange={(e) => setInputs({ minutes: e.target.value })} />
                </label>
                {unlocked("twilio") && !dialnexa && (
                    <label className="text-[11px] text-fg-3">
                        Calling to
                        <Select value={v.dest} onChange={(e) => setInputs({ dest: e.target.value })} options={TWILIO_PER_MIN.map((d) => ({ value: d.code, label: d.name }))} />
                    </label>
                )}
            </div>
            <div className="space-y-1">
                {dialnexa ? (
                    <div className="flex items-start justify-between gap-3 rounded-lg border border-transparent px-2.5 py-1.5">
                        <div className="min-w-0">
                            <p className="text-[12.5px] font-medium text-fg">Dialnexa (agent, calls and number)</p>
                            <p className="text-[11px] text-fg-3">Paid from your Dialnexa wallet in rupees: the number&apos;s monthly rent plus a per-minute rate in your Dialnexa plan. No Vapi or Twilio is used. Dialnexa publishes no per-minute rate to other apps, so check it in Dialnexa; real calls show their exact cost in Costs.</p>
                        </div>
                        <p className="shrink-0 text-[12.5px] font-semibold text-fg">In ₹</p>
                    </div>
                ) : (
                    <>
                        {row("vapi", maqsam ? "AI voice agent" : "Vapi (AI voice)", `${usd(vapiLow)}–${usd(vapiHigh)}`, `${usd(VAPI_PER_MIN.low)}–${usd(VAPI_PER_MIN.high)} per talk minute, about ${talk.toLocaleString()} minutes`, "")}
                        {maqsam
                            ? row("twilio", "Maqsam (phone line)", mqLow === null ? `${usd(talk * MAQSAM_CONNECT_USD)}+` : `${usd(phoneLow)}–${usd(phoneHigh)}`, mqLow === null ? `Maqsam's rate for ${place.name} is not on its rate card here: ${usd(MAQSAM_CONNECT_USD)}/min connect fee shown, plus Maqsam's own per-minute rate, $50 per month for each number and a $300 monthly commitment` : `${usd(mqLow)}–${usd(mqHigh ?? mqLow)} per minute to ${place.name} (Maqsam rate plus ${usd(MAQSAM_CONNECT_USD)}/min connect fee), plus $50 per month for each number (and a $300 monthly commitment: unused money below $300 is lost, only the amount above carries forward)`, "added at the phone step")
                            : row("twilio", "Twilio (phone line)", usd(twilio), `About ${usd(place.perMin)}/min to ${place.name} plus ${usd(TWILIO_NUMBER_PER_MONTH)}/month for the number`, "added at the Twilio step")}
                    </>
                )}
                {row("ai", "AI key (call analysis)", ai === null ? "—" : usd(ai), perCall === null ? "Price unknown for this model" : `${AI_MODEL_PRICES[aiModel || DEFAULT_MODEL]?.label}: about ${usd(perCall)} per answered call`, "added at the AI key step")}
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
                <p className="text-[12px] text-fg-2">{stage === "ai" ? "Total, paid to the providers" : "Total so far"}</p>
                <p className="text-[13.5px] font-semibold tabular-nums text-fg">
                    {usd(totalLow)}–{usd(totalHigh)}
                </p>
            </div>

            {stage === "ai" && (
                <div className="mt-3 border-t border-line pt-3">
                    <p className="mb-1.5 text-[12px] font-semibold text-fg">Compare analysis models ({answered.toLocaleString()} answered calls a month)</p>
                    <div className="overflow-hidden rounded-lg border border-line">
                        {Object.entries(AI_MODEL_PRICES).map(([id, m]) => {
                            const each = analysisCostPerCall(id)!;
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    onClick={() => onPickModel?.(id)}
                                    className={`flex w-full items-center justify-between gap-3 border-b border-line px-2.5 py-1.5 text-left last:border-0 ${id === aiModel ? "bg-brand/10" : "hover:bg-tint/[0.04]"}`}
                                >
                                    <span className="min-w-0">
                                        <span className="block text-[12px] font-medium text-fg">{m.label}</span>
                                        <span className="block text-[11px] text-fg-3">{m.best}</span>
                                    </span>
                                    <span className="shrink-0 text-right">
                                        <span className="block text-[12px] font-semibold tabular-nums text-fg">{usd(answered * each)}/month</span>
                                        <span className="block text-[11px] tabular-nums text-fg-3">{usd(each)} per call</span>
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
            <p className="mt-2 text-[10.5px] leading-relaxed text-fg-3">
                Estimate only: assumes about {ANSWER_RATE * 100}% of dials connect; voicemails and unanswered calls are not analysed. Check each provider&apos;s pricing page for exact prices.
            </p>
        </div>
    );
}


const COUNTRY_NAME: Record<string, string> = { IN: "India", US: "United States", GB: "United Kingdom", CA: "Canada", AU: "Australia", AE: "UAE", SG: "Singapore" };
const inrText = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

/** Dialnexa: one rupee wallet pays for the agent, the calls and the number. Uses the rent Dialnexa lists and the rate measured from real calls. */
function DialnexaEstimate({ stage, aiModel }: { stage: CostStage; aiModel?: string }) {
    const v = useInputs();
    const calls = Math.max(0, Math.min(1_000_000, Number(v.calls) || 0));
    const minutes = Math.max(0, Math.min(30, Number(v.minutes) || 0));
    const answered = Math.round(calls * ANSWER_RATE);
    const talk = answered * minutes;
    const plan = useDialnexaRates();
    const [rentIso, setRentIso] = useState("IN");
    const isos = Object.keys(plan.rentByCountry ?? {});
    const rent = rentFor(plan, rentIso);
    const perMin = plan.perMinuteInr;
    const perCall = analysisCostPerCall(aiModel || DEFAULT_MODEL);
    const aiUsd = perCall !== null ? answered * perCall : null;
    const callsInr = talk * perMin;
    const row = (label: string, value: string, hint: string) => (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-transparent px-2.5 py-1.5">
            <div className="min-w-0">
                <p className="text-[12.5px] font-medium text-fg">{label}</p>
                <p className="text-[11px] text-fg-3">{hint}</p>
            </div>
            <p className="shrink-0 text-[12.5px] font-semibold tabular-nums text-fg">{value}</p>
        </div>
    );
    return (
        <div className="glass-inset rounded-xl p-3.5">
            <p className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-fg">
                <Calculator size={14} className="text-brand" /> Rough monthly cost
            </p>
            <div className={`mb-3 grid gap-2 ${isos.length > 1 ? "grid-cols-3" : "grid-cols-2"}`}>
                <label className="text-[11px] text-fg-3">
                    Calls per month
                    <Input type="number" inputMode="numeric" value={v.calls} onChange={(e) => setInputs({ calls: e.target.value })} />
                </label>
                <label className="text-[11px] text-fg-3">
                    Average talk (minutes)
                    <Input type="number" inputMode="decimal" value={v.minutes} onChange={(e) => setInputs({ minutes: e.target.value })} />
                </label>
                {isos.length > 1 && (
                    <label className="text-[11px] text-fg-3">
                        Number in
                        <Select value={rentIso} onChange={(e) => setRentIso(e.target.value)} options={isos.map((c) => ({ value: c, label: COUNTRY_NAME[c] ?? c }))} />
                    </label>
                )}
            </div>
            <div className="space-y-1">
                {row(`Calls (about ${talk.toLocaleString("en-IN")} talk minutes)`, inrText(callsInr), `${inrRate(perMin)} per minute on your Dialnexa plan (agent, voice and phone line)`)}
                {row("Phone number rent", `${inrRate(rent)} / month`, "Taken from your Dialnexa wallet each month")}
                {stage === "ai" && row("AI key (call analysis)", aiUsd === null ? "—" : usd(aiUsd), perCall === null ? "Price unknown for this model" : `${AI_MODEL_PRICES[aiModel || DEFAULT_MODEL]?.label}: about ${usd(perCall)} per answered call`)}
            </div>
            <p className="mt-2 border-t border-line pt-2 text-[12px] text-fg-2">
                Total: <b className="text-fg">{inrText(callsInr + rent)}</b> a month on your Dialnexa wallet{stage === "ai" && aiUsd !== null ? `, plus ${usd(aiUsd)} on your AI key` : ""}.
            </p>
        </div>
    );
}

export function CostEstimate(props: { stage: CostStage; aiModel?: string; onPickModel?: (model: string) => void }) {
    const { stack } = useVoiceProfile();
    return stack === "dialnexa" ? <DialnexaEstimate stage={props.stage} aiModel={props.aiModel} /> : <CostEstimateInner {...props} />;
}
