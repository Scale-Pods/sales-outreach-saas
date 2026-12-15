"use client";

import { useEffect, useState } from "react";
import { Receipt, RefreshCw } from "lucide-react";
import { Button, Card, Field, Select, fmtDate } from "@/components/saas/ui";
import { TWILIO_PER_MIN, analysisCostPerCall, usd } from "@/lib/voice/setup/cost-estimates";
import { useCosts } from "./cost-panel";

const money = (n: number) => (n ? usd(n) : "$0");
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
export function AgentCost({ agentId }: { agentId: string }) {
    const [round, setRound] = useState(0);
    const { data: d, error } = useCosts(`/api/voice/costs?range=all&agent=${agentId}&r=${round}`);
    const t = d?.totals;
    const last = d?.recent[0];

    // Twilio: the exact rate of the connected account, per destination country
    const [countries, setCountries] = useState<{ code: string; name: string }[] | null>(null);
    const [country, setCountry] = useState("IN");
    const [rates, setRates] = useState<Rates | null>(null);
    const [twilioNote, setTwilioNote] = useState<string | null>(null);
    useEffect(() => {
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
    const ai = analysisCostPerCall("claude-sonnet-5-5") ?? 0;
    const totalLow = twLow === null ? null : VAPI_LOW + twLow;
    const totalHigh = twHigh === null ? null : VAPI_HIGH + twHigh;

    const line = (label: string, value: string, bold = false) => (
        <div className={`flex items-center justify-between gap-3 text-[13px] ${bold ? "border-t border-line pt-1.5 font-semibold" : ""}`}>
            <span className={bold ? "text-fg" : "text-fg-2"}>{label}</span>
            <span className="font-medium tabular-nums text-fg">{value}</span>
        </div>
    );
    const mins = t?.minutes ?? 0;
    const measured = (v: number | undefined) => (mins > 0 && v !== undefined ? v / mins : null);

    return (
        <Card title="Cost of this agent" description="What one call costs you per minute at Vapi and Twilio, and all together." icon={Receipt} accent="#8B5CF6">
            <div className="space-y-4">
                <div>
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-fg-3">Vapi · per minute</p>
                    <div className="glass-inset space-y-1.5 rounded-xl p-3">
                        {VAPI_ROWS.map((r) => {
                            const m = measured(t?.parts?.[r.key]);
                            return line(r.label, m !== null ? `${usd(m)} measured` : range(r.low, r.high));
                        })}
                        {line("Vapi total per minute", mins > 0 && t ? `${usd(t.vapi / mins)} measured` : range(VAPI_LOW, VAPI_HIGH), true)}
                    </div>
                    <p className="mt-1.5 text-[11px] text-fg-3">
                        {mins > 0 ? "Measured from your real calls on this agent." : "Vapi's published rates for its default providers."} Vapi also shows this agent&apos;s exact cost per minute on its assistant page in the Vapi dashboard.
                    </p>
                </div>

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

                <div>
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-fg-3">All together</p>
                    <div className="glass-inset space-y-1.5 rounded-xl p-3">
                        {line("Per minute (Vapi + Twilio)", totalLow === null ? "—" : range(totalLow, totalHigh ?? totalLow), true)}
                        {totalLow !== null && line("2-minute call", range(2 * totalLow + ai, 2 * (totalHigh ?? totalLow) + ai))}
                        {totalLow !== null && line("5-minute call", range(5 * totalLow + ai, 5 * (totalHigh ?? totalLow) + ai))}
                    </div>
                    <p className="mt-1.5 text-[11px] text-fg-3">Calls include about {usd(ai)} for the AI call analysis on your own key. Voicemails and unanswered calls cost less.</p>
                </div>

                {error ? (
                    <p className="text-[12px] text-fg-3">Could not load your real calls: {error}</p>
                ) : t && t.calls > 0 ? (
                    <div className="space-y-2 border-t border-line pt-3">
                        <p className="text-[13px] text-fg-2">
                            Your real calls: <b className="text-[16px] tabular-nums text-fg">{money(t.perCall)}</b> per call · {money(t.perMinute)} per talk minute, from {t.calls} call{t.calls === 1 ? "" : "s"}
                        </p>
                        {last && (
                            <div className="glass-inset space-y-1 rounded-xl p-3">
                                <p className="text-[12px] font-semibold text-fg">Last call · {fmtDate(last.at)} · {Math.round(last.seconds)}s{last.test ? " · test" : ""}</p>
                                {line("Vapi (AI voice)", money(last.vapi))}
                                {line("Twilio (phone line)", last.twilio === null ? (last.phone ? "Not priced yet" : "No phone line") : money(last.twilio))}
                                {line("Call analysis (your AI key)", money(last.ai))}
                                {line("Total", money(last.total), true)}
                            </div>
                        )}
                        <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => setRound(round + 1)}>Refresh</Button>
                        <p className="text-[11px] text-fg-3">A new call shows here about a minute after it ends; Twilio can take a few minutes more to price it.</p>
                    </div>
                ) : (
                    d && (
                        <div className="flex items-center gap-3 border-t border-line pt-3">
                            <p className="text-[12px] text-fg-3">No calls yet. Place a test call to see the measured figure.</p>
                            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => setRound(round + 1)}>Refresh</Button>
                        </div>
                    )
                )}
            </div>
        </Card>
    );
}
