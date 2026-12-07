"use client";

import { useEffect, useState } from "react";
import {
    ArrowLeft, ArrowRight, AudioLines, BookOpen, Bot, CalendarCheck, Check, ExternalLink, MessageCircle, Mic, Pause, PhoneCall, PhoneForwarded, PhoneOff, Play, RefreshCw, Rocket,
    Settings2, Sparkles, UserCog, Volume2,
} from "lucide-react";
import { Badge, Button, Callout, Card, ChoiceCard, Field, Input, Select, Slider, Stepper, Textarea, Toggle, ToggleRow, cx, fmtDate, toast } from "@/components/saas/ui";
import { KnowledgeBase } from "@/components/saas/knowledge-base";
import { BACKGROUND, LANGUAGES, VOICES, voiceProviderColor, voiceProviderLabel } from "@/lib/voice/agents/templates";
import type { VoiceAgent } from "@/lib/voice/agents/templates";
import { VAPI_LANGUAGES, VAPI_MODELS } from "@/lib/voice/vapi/catalog";
import { toDeployable, useAnalysisSettings, useVoiceApi } from "@/lib/voice/vapi/client";
import type { VapiNumber } from "@/lib/voice/vapi/client";
import { speak, stopSpeaking } from "./voice-preview";

const ACCENT = "#A78BFA";
const STEPS = ["Basics", "Voice", "Brain & knowledge", "Behaviour & tools", "Phone number", "Review & deploy"];

/** Brings agents saved before the Vapi catalogue onto valid values. */
function normalise(a: VoiceAgent): VoiceAgent {
    const d = toDeployable(a);
    const model = VAPI_MODELS.find((m) => m.provider === a.llmProvider);
    return {
        ...a,
        voiceId: d.voiceId,
        language: d.language,
        backgroundSound: d.backgroundSound,
        llmProvider: model ? a.llmProvider : "openai",
        model: model?.models.includes(a.model) ? a.model : (model ?? VAPI_MODELS[0]).models[0],
    };
}

export function AgentBuilder({ agent: initial, onSave, onClose, onOpenSetup }: { agent: VoiceAgent; onSave: (a: VoiceAgent) => void; onClose: () => void; onOpenSetup: () => void }) {
    const [a, setA] = useState<VoiceAgent>(() => normalise(initial));
    const [step, setStep] = useState(0);
    useEffect(() => () => stopSpeaking(), []);
    const up = (p: Partial<VoiceAgent>) => setA((s) => ({ ...s, ...p, updatedAt: new Date().toISOString() }));
    const upTools = (p: Partial<VoiceAgent["tools"]>) => setA((s) => ({ ...s, tools: { ...s.tools, ...p } }));
    const imported = a.source !== "scalepods";

    return (
        <div className="space-y-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                    <Button variant="secondary" icon={ArrowLeft} aria-label="Back to agents" onClick={onClose} />
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="truncate text-[20px] font-semibold tracking-[-0.025em] text-white">{a.name || "Untitled agent"}</h1>
                            <Badge tone={a.status === "live" ? "green" : a.status === "paused" ? "amber" : "slate"} dot>
                                {a.status}
                            </Badge>
                            {a.externalId ? <Badge tone="violet">In Vapi</Badge> : <Badge tone="slate">Not deployed</Badge>}
                            {imported && <Badge tone="amber">Imported · {a.source}</Badge>}
                        </div>
                        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>
                            Step {step + 1} of {STEPS.length} · {STEPS[step]}
                            {a.deployedAt && ` · last deployed ${fmtDate(a.deployedAt, true)}`}
                        </p>
                    </div>
                </div>
                <div className="flex gap-2">
                    {a.externalId && (
                        <Button variant="ghost" icon={ExternalLink} onClick={() => window.open(`https://dashboard.vapi.ai/assistants/${a.externalId}`, "_blank")}>
                            Open in Vapi
                        </Button>
                    )}
                    <Button
                        variant="secondary"
                        onClick={() => {
                            onSave(a);
                            toast("Draft saved", { description: "Deploy on the last step to push changes to Vapi." });
                        }}
                    >
                        Save draft
                    </Button>
                </div>
            </div>

            {imported && (
                <Callout tone="amber" title="Imported agent">
                    Deploying from here overwrites this assistant&apos;s prompt, voice and settings in {a.source}. To keep its existing setup and only add call sentiment, use “Connect sentiment” on the agent card instead.
                </Callout>
            )}

            <div className="glass rounded-2xl px-5 py-4">
                <Stepper steps={STEPS} current={step} onStep={setStep} />
            </div>

            {step === 0 && (
                <Card title="Agent basics" description="Who the agent is and how the call starts." icon={UserCog} accent={ACCENT}>
                    <div className="grid gap-4 md:grid-cols-2">
                        <Field label="Agent name" required hint="Max 40 characters (Vapi limit).">
                            <Input maxLength={40} value={a.name} onChange={(e) => up({ name: e.target.value })} />
                        </Field>
                        <Field label="Use case">
                            <Select value={a.useCase} onChange={(e) => up({ useCase: e.target.value })} options={["Sales", "Support", "Real estate", "Finance", "Customer success", "Recruiting", "Custom"]} />
                        </Field>
                        <Field label="Call direction">
                            <div className="grid grid-cols-3 gap-2">
                                {(["outbound", "inbound", "both"] as const).map((d) => (
                                    <button
                                        key={d}
                                        type="button"
                                        onClick={() => up({ direction: d })}
                                        className="glass-inset h-10 rounded-[10px] text-[12.5px] font-semibold capitalize transition-colors"
                                        style={a.direction === d ? { color: "#fff", borderColor: `${ACCENT}AA`, background: `${ACCENT}22` } : { color: "var(--text-3)" }}
                                    >
                                        {d}
                                    </button>
                                ))}
                            </div>
                        </Field>
                        <Field label="Conversation language" hint={`Speech-to-text: Deepgram ${VAPI_LANGUAGES.find((l) => l.label === a.language)?.transcriber.model ?? "nova-3"} (${VAPI_LANGUAGES.find((l) => l.label === a.language)?.transcriber.language ?? "en"})`}>
                            <Select value={a.language} onChange={(e) => up({ language: e.target.value })} options={LANGUAGES} />
                        </Field>
                        <Field label="First message" className="md:col-span-2" hint="What the agent says when the call connects. Use {{first_name}} and {{company}} — filled from the lead when a call is placed.">
                            <Textarea rows={3} value={a.firstMessage} onChange={(e) => up({ firstMessage: e.target.value })} />
                        </Field>
                    </div>
                </Card>
            )}

            {step === 1 && <VoiceStep a={a} up={up} />}

            {step === 2 && (
                <div className="space-y-5">
                    <Card title="Brain" description="The model and instructions that drive the conversation." icon={Bot} accent={ACCENT}>
                        <div className="grid gap-4 md:grid-cols-3">
                            <Field label="LLM provider">
                                <Select
                                    value={a.llmProvider}
                                    onChange={(e) => {
                                        const p = VAPI_MODELS.find((x) => x.provider === e.target.value)!;
                                        up({ llmProvider: p.provider, model: p.models[0] });
                                    }}
                                    options={VAPI_MODELS.map((p) => ({ value: p.provider, label: p.label }))}
                                />
                            </Field>
                            <Field label="Model">
                                <Select value={a.model} onChange={(e) => up({ model: e.target.value })} options={VAPI_MODELS.find((p) => p.provider === a.llmProvider)?.models ?? []} />
                            </Field>
                            <Field label="Temperature">
                                <Slider value={a.temperature} min={0} max={1} step={0.1} onChange={(v) => up({ temperature: v })} format={(v) => v.toFixed(1)} />
                            </Field>
                            <Field label="System prompt" className="md:col-span-3" aside={`${a.systemPrompt.length} chars`} hint="Sent to Vapi as the assistant's system message. Tool rules (transfer, end call, booking) are appended automatically.">
                                <Textarea
                                    rows={12}
                                    value={a.systemPrompt}
                                    placeholder={"# Role\nYou are …\n\n# Goal\n…\n\n# Conversation flow\n1. …\n\n# Rules\n- Keep responses under 2 sentences\n- Never invent prices"}
                                    onChange={(e) => up({ systemPrompt: e.target.value })}
                                />
                            </Field>
                        </div>
                    </Card>
                    <Card title="Knowledge base" description="Reference material for your team. To give the live agent facts, paste the essentials into the system prompt (Vapi knowledge-base upload is not wired yet)." icon={BookOpen} accent={ACCENT}>
                        <KnowledgeBase channel="voice" accent={ACCENT} />
                    </Card>
                </div>
            )}

            {step === 3 && (
                <div className="grid gap-5 lg:grid-cols-2">
                    <Card title="Conversation behaviour" icon={Settings2} accent={ACCENT}>
                        <div className="space-y-5">
                            <Field label="Interruption sensitivity" hint="Higher = the agent stops talking sooner when the caller speaks.">
                                <Slider value={a.interruption} min={0} max={1} step={0.1} onChange={(v) => up({ interruption: v })} format={(v) => v.toFixed(1)} />
                            </Field>
                            <Field label="Maximum call duration (minutes)">
                                <Slider value={a.maxDuration} min={1} max={30} onChange={(v) => up({ maxDuration: v })} format={(v) => `${v}m`} />
                            </Field>
                            <Field label="Background ambience">
                                <Select value={a.backgroundSound} onChange={(e) => up({ backgroundSound: e.target.value })} options={BACKGROUND} />
                            </Field>
                            <Field label="End-call phrases" hint="Comma-separated. The call ends when the agent says one of these.">
                                <Input value={a.endCallPhrases} onChange={(e) => up({ endCallPhrases: e.target.value })} />
                            </Field>
                        </div>
                        <div className="mt-4 border-t" style={{ borderColor: "var(--line)" }}>
                            <ToggleRow title="Voicemail detection" description="Detect answering machines. Turn off to always talk." checked={a.voicemail} onChange={(v) => up({ voicemail: v })} />
                            {a.voicemail && (
                                <Field label="Voicemail message (optional)" className="pb-3">
                                    <Input value={a.voicemailMessage ?? ""} placeholder="Hi {{first_name}}, it's Sarah from {{company}} — I'll try you again later." onChange={(e) => up({ voicemailMessage: e.target.value })} />
                                </Field>
                            )}
                            <ToggleRow title="Record calls" description="Recordings are needed for the call log and review." checked={a.recording} onChange={(v) => up({ recording: v })} />
                        </div>
                    </Card>
                    <Card title="Tools & actions" description="What the agent can do during the call." icon={Sparkles} accent="#F59E0B">
                        <div className="space-y-2.5">
                            {[
                                { k: "endCall" as const, icon: PhoneOff, t: "End call", d: "Vapi endCall tool — hangs up when the goal is reached." },
                                { k: "transfer" as const, icon: PhoneForwarded, t: "Transfer to a human", d: "Vapi transferCall tool to your team's number." },
                                { k: "bookMeeting" as const, icon: CalendarCheck, t: "Offer a booking link", d: "Agent offers slots and promises your booking link." },
                                { k: "crmUpdate" as const, icon: UserCog, t: "Score & update CRM", d: "Sentiment, lead status and note after every call (Call analysis tab)." },
                                { k: "whatsappFollowup" as const, icon: MessageCircle, t: "WhatsApp follow-up", d: "Triggered from your n8n CRM webhook after the call." },
                            ].map((tool) => (
                                <div key={tool.k} className="glass-inset flex items-center gap-3 rounded-xl px-3.5 py-3">
                                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" style={{ background: "rgba(245,158,11,0.12)", color: "#FCD34D" }}>
                                        <tool.icon size={15} />
                                    </span>
                                    <div className="min-w-0 flex-1">
                                        <p className="text-[13px] font-medium text-white">{tool.t}</p>
                                        <p className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>{tool.d}</p>
                                    </div>
                                    <Toggle size="sm" checked={!!a.tools[tool.k]} onChange={(v) => upTools({ [tool.k]: v })} label={tool.t} />
                                </div>
                            ))}
                            {a.tools.transfer && (
                                <Field label="Transfer number (E.164)" className="pt-1">
                                    <Input mono value={a.tools.transferNumber} placeholder="+14155550123" onChange={(e) => upTools({ transferNumber: e.target.value })} />
                                </Field>
                            )}
                            {a.tools.bookMeeting && (
                                <Field label="Booking link" className="pt-1">
                                    <Input value={a.bookingLink ?? ""} placeholder="https://cal.com/your-team/intro" onChange={(e) => up({ bookingLink: e.target.value })} />
                                </Field>
                            )}
                        </div>
                    </Card>
                </div>
            )}

            {step === 4 && <NumberStep a={a} up={up} onOpenSetup={onOpenSetup} />}

            {step === 5 && <ReviewStep a={a} setA={setA} onSave={onSave} onOpenSetup={onOpenSetup} />}

            <div className="glass-strong sticky bottom-0 z-20 flex items-center justify-between gap-3 rounded-2xl px-4 py-3 lg:mr-[76px]">
                <Button variant="ghost" icon={ArrowLeft} disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
                    Back
                </Button>
                <span className="hidden text-[12px] sm:block" style={{ color: "var(--text-3)" }}>
                    {STEPS[step]}
                </span>
                {step < STEPS.length - 1 ? (
                    <Button
                        variant="primary"
                        iconRight={ArrowRight}
                        onClick={() => {
                            if (step === 0 && !a.name.trim()) return toast("Give your agent a name", { tone: "error" });
                            onSave(a);
                            setStep((s) => s + 1);
                        }}
                    >
                        Continue
                    </Button>
                ) : (
                    <Button variant="ghost" onClick={onClose}>
                        Done
                    </Button>
                )}
            </div>
        </div>
    );
}

function VoiceStep({ a, up }: { a: VoiceAgent; up: (p: Partial<VoiceAgent>) => void }) {
    const [playing, setPlaying] = useState<string | null>(null);
    const [filter, setFilter] = useState("All");
    const providers = ["All", ...Array.from(new Set(VOICES.map((v) => voiceProviderLabel(v))))];
    const list = VOICES.filter((v) => filter === "All" || voiceProviderLabel(v) === filter);
    const selected = VOICES.find((v) => v.id === a.voiceId);

    const play = (id: string) => {
        if (playing === id) {
            stopSpeaking();
            setPlaying(null);
            return;
        }
        setPlaying(id);
        if (!speak(a.firstMessage, VOICES.find((v) => v.id === id), 1, () => setPlaying(null))) toast("Preview not supported in this browser", { tone: "error" });
    };

    return (
        <div className="space-y-5">
            <Card title="Choose a voice" description="All voices are available in Vapi without extra keys. Preview uses your browser's voice as an approximation — use a test call to hear the real one." icon={AudioLines} accent={ACCENT}>
                <div className="mb-4 flex flex-wrap gap-1.5">
                    {providers.map((p) => (
                        <button
                            key={p}
                            type="button"
                            onClick={() => setFilter(p)}
                            className="h-8 rounded-full px-3 text-[12px] font-semibold transition-colors"
                            style={filter === p ? { color: "#fff", background: `${ACCENT}30`, border: `1px solid ${ACCENT}80` } : { color: "var(--text-3)", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.10)" }}
                        >
                            {p}
                        </button>
                    ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {list.map((v) => {
                        const isSel = a.voiceId === v.id;
                        return (
                            <div
                                key={v.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => up({ voiceId: v.id })}
                                onKeyDown={(e) => e.key === "Enter" && up({ voiceId: v.id })}
                                className="glass glass-hover flex cursor-pointer items-center gap-3 rounded-2xl p-3.5"
                                style={isSel ? { borderColor: `${ACCENT}AA`, boxShadow: `0 0 0 3px ${ACCENT}26` } : undefined}
                            >
                                <button
                                    type="button"
                                    aria-label={playing === v.id ? `Stop ${v.name}` : `Preview ${v.name}`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        play(v.id);
                                    }}
                                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition-transform hover:scale-105"
                                    style={{ background: `linear-gradient(135deg, ${ACCENT}, #6366F1)`, boxShadow: `0 6px 18px -6px ${ACCENT}` }}
                                >
                                    {playing === v.id ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
                                </button>
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13.5px] font-semibold text-white">{v.name}</p>
                                    <p className="truncate text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                        {v.accent} · {v.style}
                                    </p>
                                    <span className="mt-1 inline-block text-[10.5px] font-semibold" style={{ color: voiceProviderColor(v) }}>
                                        {voiceProviderLabel(v)}
                                    </span>
                                </div>
                                {isSel && (
                                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white" style={{ background: ACCENT }}>
                                        <Check size={12} />
                                    </span>
                                )}
                            </div>
                        );
                    })}
                </div>
            </Card>
            {selected?.provider === "11labs" && (
                <Card title="Voice tuning" icon={Volume2} accent={ACCENT}>
                    <Field label="Stability" hint="Lower = more expressive, higher = more consistent (ElevenLabs).">
                        <Slider value={a.stability} min={0} max={1} step={0.05} onChange={(v) => up({ stability: v })} format={(v) => v.toFixed(2)} />
                    </Field>
                </Card>
            )}
        </div>
    );
}

function NumberStep({ a, up, onOpenSetup }: { a: VoiceAgent; up: (p: Partial<VoiceAgent>) => void; onOpenSetup: () => void }) {
    const api = useVoiceApi();
    const [numbers, setNumbers] = useState<VapiNumber[] | null>(null);
    const [loading, setLoading] = useState(false);
    const load = async () => {
        if (!api.vapiConnected) return;
        setLoading(true);
        try {
            setNumbers((await api.listNumbers()).numbers);
        } catch (e) {
            toast("Could not load numbers", { description: (e as Error).message, tone: "error" });
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => {
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [api.vapiConnected]);

    return (
        <Card
            title="Phone number"
            description="Pick the Vapi number this agent answers and calls from. It's attached when you deploy."
            icon={PhoneCall}
            accent={ACCENT}
            actions={
                api.vapiConnected ? (
                    <Button size="sm" variant="ghost" icon={RefreshCw} loading={loading} onClick={load}>
                        Refresh
                    </Button>
                ) : undefined
            }
        >
            {!api.vapiConnected ? (
                <Callout tone="amber" title="Connect Vapi first">
                    <button type="button" className="font-semibold text-[#C4B5FD] hover:underline" onClick={onOpenSetup}>
                        Open Vapi setup →
                    </button>
                </Callout>
            ) : numbers && numbers.length === 0 ? (
                <Callout tone="amber" title="No numbers in your Vapi account">
                    Import or buy a Twilio number in Vapi setup (steps 3–4), or skip this step and attach a number later.{" "}
                    <button type="button" className="font-semibold text-[#C4B5FD] hover:underline" onClick={onOpenSetup}>
                        Open Vapi setup →
                    </button>
                </Callout>
            ) : (
                <div className="grid gap-3 md:grid-cols-2">
                    {(numbers ?? []).map((n) => {
                        const taken = n.assistantId && n.assistantId !== a.externalId;
                        return (
                            <ChoiceCard key={n.id} accent={ACCENT} selected={a.numberId === n.id} onClick={() => up({ numberId: a.numberId === n.id ? undefined : n.id })}>
                                <p className="font-mono text-[15px] font-semibold text-white">{n.number}</p>
                                <p className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>
                                    {n.name ?? "Unnamed"} · {n.provider}
                                </p>
                                {taken && <p className="mt-2 text-[11.5px]" style={{ color: "#FCD34D" }}>Attached to another assistant — deploying moves it here.</p>}
                            </ChoiceCard>
                        );
                    })}
                </div>
            )}
        </Card>
    );
}

function ReviewStep({ a, setA, onSave, onOpenSetup }: { a: VoiceAgent; setA: (a: VoiceAgent) => void; onSave: (a: VoiceAgent) => void; onOpenSetup: () => void }) {
    const api = useVoiceApi();
    const [analysis] = useAnalysisSettings();
    const voice = VOICES.find((v) => v.id === a.voiceId);
    const [talking, setTalking] = useState(false);
    const [deploying, setDeploying] = useState(false);
    const [calling, setCalling] = useState(false);
    const [callTo, setCallTo] = useState("");
    useEffect(() => () => stopSpeaking(), []);

    const checks = [
        { ok: !!a.name.trim(), t: "Agent named" },
        { ok: !!a.firstMessage.trim(), t: "First message set" },
        { ok: a.systemPrompt.trim().length > 40, t: "System prompt written (40+ characters)" },
        { ok: !!voice, t: "Voice selected" },
        { ok: api.vapiConnected, t: "Vapi connected" },
        { ok: !!a.numberId, t: "Phone number chosen", optional: true },
    ];
    const ready = checks.filter((c) => !c.optional).every((c) => c.ok);

    const deploy = async () => {
        setDeploying(true);
        try {
            const res = await api.deployAgent(toDeployable(a, a.bookingLink), analysis, a.externalId);
            if (a.numberId) await api.assignNumber(a.numberId, res.id);
            const live = { ...a, externalId: res.id, status: "live" as const, deployedAt: new Date().toISOString() };
            setA(live);
            onSave(live);
            toast(a.externalId ? "Agent updated in Vapi" : "Agent created in Vapi", {
                description: `${a.numberId ? "Number attached. " : ""}${res.webhook ? "Call sentiment is connected." : "Sentiment webhook not configured on the server yet."}`,
            });
        } catch (e) {
            toast("Deploy failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setDeploying(false);
        }
    };

    const testCall = async () => {
        if (!a.externalId || !a.numberId) return;
        setCalling(true);
        try {
            const r = await api.placeCall({ assistantId: a.externalId, phoneNumberId: a.numberId, customerNumber: callTo });
            toast("Calling now…", { description: `Call ${r.id.slice(0, 8)} is ${r.status}.` });
        } catch (e) {
            toast("Call failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setCalling(false);
        }
    };

    return (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
            <Card title="Summary" icon={Rocket} accent={ACCENT}>
                <div className="grid gap-3 sm:grid-cols-2">
                    {[
                        { k: "Direction", v: a.direction },
                        { k: "Language", v: a.language },
                        { k: "Voice", v: voice ? `${voice.name} · ${voiceProviderLabel(voice)}` : "—" },
                        { k: "Model", v: `${a.llmProvider} · ${a.model}` },
                        { k: "Max duration", v: `${a.maxDuration} min` },
                        { k: "Recording", v: a.recording ? "On" : "Off" },
                        { k: "Call analysis", v: `${analysis.sentiments.length} sentiments · ${analysis.statuses.length} statuses` },
                        { k: "Vapi assistant", v: a.externalId ? a.externalId.slice(0, 13) + "…" : "Not created yet" },
                    ].map((r) => (
                        <div key={r.k} className="glass-inset rounded-xl px-3.5 py-3">
                            <p className="text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--text-3)" }}>{r.k}</p>
                            <p className={cx("mt-1 truncate text-[13px] font-medium text-white", r.k === "Direction" && "capitalize")}>{r.v}</p>
                        </div>
                    ))}
                </div>
                <div className="mt-5 space-y-2">
                    {checks.map((c) => (
                        <div key={c.t} className="flex items-center gap-2.5 text-[12.5px]">
                            <span
                                className="flex h-5 w-5 items-center justify-center rounded-full"
                                style={{ background: c.ok ? "rgba(16,185,129,0.18)" : c.optional ? "rgba(245,158,11,0.16)" : "rgba(239,68,68,0.16)", color: c.ok ? "#34D399" : c.optional ? "#FCD34D" : "#F87171" }}
                            >
                                <Check size={11} />
                            </span>
                            <span style={{ color: c.ok ? "var(--text-1)" : "var(--text-3)" }}>
                                {c.t}
                                {c.optional && !c.ok && " (optional)"}
                            </span>
                        </div>
                    ))}
                </div>
                <div className="mt-5 flex flex-wrap gap-2">
                    {api.vapiConnected ? (
                        <Button variant="success" icon={Rocket} disabled={!ready} loading={deploying} onClick={deploy}>
                            {a.externalId ? "Update in Vapi" : "Deploy to Vapi"}
                        </Button>
                    ) : (
                        <Button variant="primary" onClick={onOpenSetup}>
                            Connect Vapi to deploy
                        </Button>
                    )}
                </div>
            </Card>

            <div className="space-y-5">
                <div className="glass relative overflow-hidden rounded-2xl p-5 text-center">
                    <div className="pointer-events-none absolute inset-x-0 -top-20 mx-auto h-48 w-48 rounded-full" style={{ background: ACCENT, opacity: talking ? 0.35 : 0.15, filter: "blur(50px)", transition: "opacity 300ms" }} />
                    <div className="relative">
                        <div className={cx("mx-auto flex h-20 w-20 items-center justify-center rounded-full", talking && "animate-pulse")} style={{ background: `linear-gradient(135deg, ${ACCENT}, #6366F1)`, boxShadow: `0 0 0 10px ${ACCENT}1A, 0 20px 50px -10px ${ACCENT}` }}>
                            <Mic size={26} color="#fff" />
                        </div>
                        <p className="mt-4 text-[14px] font-semibold text-white">Preview opener</p>
                        <p className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>Browser approximation of the first message.</p>
                        <Button
                            className="mt-4"
                            variant={talking ? "danger" : "secondary"}
                            icon={talking ? PhoneOff : Play}
                            onClick={() => {
                                if (talking) {
                                    stopSpeaking();
                                    setTalking(false);
                                } else {
                                    setTalking(true);
                                    speak(a.firstMessage, voice, 1, () => setTalking(false));
                                }
                            }}
                        >
                            {talking ? "Stop" : "Play opener"}
                        </Button>
                    </div>
                </div>
                <Card title="Real test call" icon={PhoneCall} accent={ACCENT}>
                    <div className="flex gap-2">
                        <Input className="min-w-0 flex-1" mono value={callTo} placeholder="+14155550123" onChange={(e) => setCallTo(e.target.value)} />
                        <Button variant="primary" loading={calling} disabled={!a.externalId || !a.numberId || !callTo} onClick={testCall}>
                            Call
                        </Button>
                    </div>
                    <p className="sp-hint">{!a.externalId ? "Deploy first." : !a.numberId ? "Choose a phone number in step 5 and redeploy." : "Your phone rings from the agent's number. Trial Twilio accounts can only call verified numbers."}</p>
                </Card>
            </div>
        </div>
    );
}
