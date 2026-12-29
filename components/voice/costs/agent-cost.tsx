"use client";

import { useEffect, useState } from "react";
import { Receipt } from "lucide-react";
import { Card, Field, Select } from "@/components/saas/ui";
import { TWILIO_PER_MIN, usd } from "@/lib/voice/setup/cost-estimates";
import { AED_PER_USD, MAQSAM_CONNECT_USD } from "@/lib/voice/maqsam/rates-shared";
import type { VoiceStack } from "@/lib/voice/stack";
import { useCosts } from "./cost-panel";

const range = (a: number, b: number) => (a === b ? usd(a) : `${usd(a)} – ${usd(b)}`);

/** Vapi's published per-minute rates (vapi.ai/pricing calculator: Deepgram, OpenAI, ElevenLabs), low – high. */
const VAPI_ROWS: { key: "platform" | "speechToText" | "model" | "voice"; label: string; low: number; high: number }[] = [
    { key: "platform", label: "Vapi hosting fee", low: 0.05, high: 0.05 },
    { key: "speechToText", label: "Speech to text (Deepgram)", low: 0.0095, high: 0.0099 },
    { key: "model", label: "AI model (OpenAI)", low: 0.0077, high: 0.0452 },
    { key: "voice", label: "Voice (ElevenLabs)", low: 0.0146, high: 0.0238 },
];
const VAPI_LOW = VAPI_ROWS.reduce((n, r) => n + r.low, 0);
const VAPI_HIGH = VAPI_ROWS.reduce((n, r) => n + r.high, 0);

type Rates = { country?: string; low: number | null; high: number | null; items: { name: string; price: number }[] };

/** What one call by this agent costs, per minute: Vapi, Twilio by country, and all together. Real calls show the measured figure. */
export function AgentCost({ agentId, stack = "twilio_vapi" }: { agentId: string; stack?: VoiceStack }) {
    const maqsam = stack === "maqsam_vapi";
    const [round, setRound] = useState(0);
    useEffect(() => {
        const timer = setInterval(() => !document.hidden && setRound((r) => r + 1), 30_000); // follows new calls
        return () => clearInterval(timer);
    }, []);
    const { data: d, error } = useCosts(`/api/voice/costs?range=all&agent=${agentId}&r=${round}`);
    const t = d?.totals;
    const last = d?.recent[0];

    // Twilio: the exact rate of the connected account, per destination country
    const [countries, setCountries] = useState<{ code: string; name: string }[] | null>(null);
    const [country, setCountry] = useState("IN");
    const [rates, setRates] = useState<Rates | null>(null);
    const [twilioNote, setTwilioNote] = useState<string | null>(null);
    // Maqsam: its rate card by country, plus the $0.02 a minute for connecting the number to the voice agent
    type MqLine = { country: string; prefix: string; rate: number; min: number; max: number };
    const [mq, setMq] = useState<{ currency: "USD" | "AED"; countries: MqLine[] } | null>(null);
    const [mqCountry, setMqCountry] = useState("India");
    useEffect(() => {
        if (!maqsam) return;
        fetch("/api/voice/maqsam/rates", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => j?.countries && setMq({ currency: j.currency, countries: j.countries }))
            .catch(() => undefined);
    }, [maqsam]);
    const mqLine = mq?.countries.find((c) => c.country === mqCountry) ?? mq?.countries[0] ?? null;
    const toUsd = (n: number) => (mq?.currency === "AED" ? n / AED_PER_USD : n);
    const mqLow = mqLine ? toUsd(mqLine.min) + MAQSAM_CONNECT_USD : null;
    const mqHigh = mqLine ? toUsd(mqLine.max) + MAQSAM_CONNECT_USD : null;
    useEffect(() => {
        if (maqsam) return;
        fetch("/api/voice/costs/twilio-rates", { cache: "no-store" })
            .then(async (r) => {
                const j = await r.json();
                if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
                setCountries(j.countries);
            })
            .catch((e) => {
                setCountries(null);
                setTwilioNote(e.message);
            });
    }, []);
    useEffect(() => {
        if (!countries) return;
        let on = true;
        setRates(null);
        fetch(`/api/voice/costs/twilio-rates?country=${country}`, { cache: "no-store" })
            .then(async (r) => {
                const j = await r.json();
                if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
                if (on) setRates(j);
            })
            .catch((e) => on && setTwilioNote(e.message));
        return () => {
            on = false;
        };
    }, [countries, country]);

    // not connected to Twilio: the approximate list stays usable
    const approx = TWILIO_PER_MIN.find((x) => x.code === country) ?? TWILIO_PER_MIN[0];
    const twLow = countries ? rates?.low ?? null : approx.perMin;
    const twHigh = countries ? rates?.high ?? null : approx.perMin;
    const mins = t?.minutes ?? 0;
    const vapiPerMin = t && t.calls > 0 && mins > 0 ? t.vapi / mins : null;
    const lastPerMin = last && last.seconds >= 5 ? last.vapi / (last.seconds / 60) : null;
    const lineLow = maqsam ? mqLow : twLow;
    const lineHigh = maqsam ? mqHigh : twHigh;
    const total =
        lineLow === null ? null : vapiPerMin !== null ? { low: vapiPerMin + lineLow, high: vapiPerMin + (lineHigh ?? lineLow) } : { low: VAPI_LOW + lineLow, high: VAPI_HIGH + (lineHigh ?? lineLow) };

    const line = (label: string, value: string, bold = false) => (
        <div className={`flex items-center justify-between gap-3 text-[13px] ${bold ? "border-t border-line pt-1.5 font-semibold" : ""}`}>
            <span className={bold ? "text-fg" : "text-fg-2"}>{label}</span>
            <span className="font-medium tabular-nums text-fg">{value}</span>
        </div>
    );

    return (
        <Card title="Cost of this agent" description={`What a minute of calling costs you: ${maqsam ? "the AI voice agent (from your real calls) and Maqsam" : "Vapi (from your real calls) and Twilio"}.`} icon={Receipt} accent="#8B5CF6">
            <div className="space-y-4">
                <div>
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-fg-3">{maqsam ? "AI voice agent" : "Vapi"} · per minute</p>
                    <div className="glass-inset space-y-1.5 rounded-xl p-3">
                        {vapiPerMin !== null && t ? (
                            <>
                                {VAPI_ROWS.map((r) => line(r.label, usd((t.parts?.[r.key] ?? 0) / mins)))}
                                {line(maqsam ? "AI voice per minute (average)" : "Vapi per minute (average)", usd(vapiPerMin), true)}
                                {lastPerMin !== null && line(`Last call · ${Math.round(last!.seconds)}s`, `${usd(lastPerMin)} / min`)}
                            </>
                        ) : (
                            <>
                                {line(maqsam ? "AI voice per minute" : "Vapi per minute", range(VAPI_LOW, VAPI_HIGH), true)}
                                <p className="text-[11.5px] text-fg-3">Not measured yet: this is the published range for its default model and voice.</p>
                            </>
                        )}
                    </div>
                    <p className="mt-1.5 text-[11px] text-fg-3">
                        {vapiPerMin !== null
                            ? `Taken from the measured cost of your ${t!.calls} call${t!.calls === 1 ? "" : "s"} with this agent, so a more expensive model or voice shows up here. It updates as calls go out.`
                            : "Place a test call: the exact cost per minute of this agent's model and voice then appears here."}
                    </p>
                </div>

                {maqsam ? (
                    <div>
                        <div className="mb-1.5 flex items-end justify-between gap-3">
                            <p className="text-[12px] font-semibold uppercase tracking-wide text-fg-3">Maqsam · per minute</p>
                            <Field label="Calling to" className="w-52">
                                <Select value={mqLine?.country ?? mqCountry} onChange={(e) => setMqCountry(e.target.value)} options={(mq?.countries ?? [{ country: "India" } as MqLine]).map((x) => ({ value: x.country, label: x.country }))} />
                            </Field>
                        </div>
                        <div className="glass-inset space-y-1.5 rounded-xl p-3">
                            {!mq || !mqLine ? (
                                <p className="text-[13px] text-fg-3">Loading Maqsam&apos;s rates…</p>
                            ) : (
                                <>
                                    {line(`Call rate to ${mqLine.country} (+${mqLine.prefix})`, mqLine.min === mqLine.max ? usd(toUsd(mqLine.rate)) : `${usd(toUsd(mqLine.min))} – ${usd(toUsd(mqLine.max))}`)}
                                    {line("Connecting the number to the voice agent", usd(MAQSAM_CONNECT_USD))}
                                    {line("Maqsam per minute", range(mqLow ?? 0, mqHigh ?? mqLow ?? 0), true)}
                                </>
                            )}
                        </div>
                        <p className="mt-1.5 text-[11px] text-fg-3">From Maqsam&apos;s rate list, plus $0.02 a minute that Maqsam charges for connecting the number to the voice agent. Besides this, Maqsam charges $50 per month for each number and has a $300 monthly commitment: money not used within the month is lost if the total is under $300, and only the amount above $300 carries forward. Maqsam&apos;s invoice is the final word.</p>
                    </div>
                ) : (
                <div>
                    <div className="mb-1.5 flex items-end justify-between gap-3">
                        <p className="text-[12px] font-semibold uppercase tracking-wide text-fg-3">Twilio · per minute</p>
                        <Field label="Calling to" className="w-52">
                            <Select
                                value={country}
                                onChange={(e) => setCountry(e.target.value)}
                                options={(countries ?? TWILIO_PER_MIN.map((x) => ({ code: x.code, name: x.name }))).map((x) => ({ value: x.code, label: x.name }))}
                            />
                        </Field>
                    </div>
                    <div className="glass-inset space-y-1.5 rounded-xl p-3">
                        {countries && !rates && <p className="text-[13px] text-fg-3">Loading Twilio&apos;s price…</p>}
                        {countries && rates && (rates.items.length ? rates.items.slice(0, 6).map((x) => line(x.name, `${usd(x.price)} / min`)) : <p className="text-[13px] text-fg-3">Twilio lists no price for this country.</p>)}
                        {countries && rates && rates.items.length > 6 && <p className="text-[11.5px] text-fg-3">+ {rates.items.length - 6} more networks, up to {usd(rates.high ?? 0)}.</p>}
                        {!countries && line(approx.name, `≈ ${usd(approx.perMin)} / min`)}
                        {line("Twilio per minute", twLow === null ? "—" : range(twLow, twHigh ?? twLow), true)}
                    </div>
                    <p className="mt-1.5 text-[11px] text-fg-3">
                        {countries ? "Twilio's own rate for your connected account." : `Approximate. ${twilioNote ?? "Connect Twilio"} to see Twilio's exact price for every country.`}
                    </p>
                </div>
                )}

                <div>
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-fg-3">Per minute together</p>
                    <div className="glass-inset space-y-1.5 rounded-xl p-3">
                        {line(maqsam ? "AI voice + Maqsam" : "Vapi + Twilio", total === null ? "—" : range(total.low, total.high), true)}
                    </div>
                </div>
            </div>
        </Card>
    );
}
