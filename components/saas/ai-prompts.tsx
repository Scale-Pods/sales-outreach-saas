"use client";

import { useMemo, useState } from "react";
import { Bot, ChevronDown, Clock, FlaskConical, GripVertical, Plus, ShieldCheck, Sparkles, Trash2, Wand2, Zap } from "lucide-react";
import { Badge, Button, Card, Field, Input, SaveBar, Select, Slider, Textarea, Toggle, ToggleRow, cx, toast } from "./ui";
import { useDraft, uid } from "@/lib/saas/store";
import { AI_PROVIDERS, INTENTS, TRIGGER_ACTIONS, defaultAiConfig } from "@/lib/saas/channels";
import type { AiConfig, Channel, ReplyTrigger } from "@/lib/saas/channels";

const TONES = ["Friendly & professional", "Formal & concise", "Casual & warm", "Consultative expert", "Direct & confident"];
const LANGS = ["Auto-detect (reply in sender's language)", "English", "Arabic", "Hindi", "Spanish", "French", "German"];
const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Qatar", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Singapore"];

export function AiPrompts({ channel, accent }: { channel: Channel; accent: string }) {
    const { draft, set, save, reset, dirty } = useDraft<AiConfig>(`${channel}.ai`, defaultAiConfig(channel));
    const provider = AI_PROVIDERS.find((p) => p.value === draft.provider) ?? AI_PROVIDERS[0];

    const updateTrigger = (id: string, p: Partial<ReplyTrigger>) => set({ triggers: draft.triggers.map((t) => (t.id === id ? { ...t, ...p } : t)) });

    return (
        <div className="space-y-5">
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
                <Card title="Agent persona & system prompt" description="The base instructions used for every AI-written reply on this channel." icon={Bot} accent={accent}>
                    <div className="grid gap-4 md:grid-cols-2">
                        <Field label="Persona name">
                            <Input value={draft.persona} onChange={(e) => set({ persona: e.target.value })} />
                        </Field>
                        <Field label="Tone of voice">
                            <Select value={draft.tone} onChange={(e) => set({ tone: e.target.value })} options={TONES} />
                        </Field>
                        <Field label="Reply language" className="md:col-span-2">
                            <Select value={draft.language} onChange={(e) => set({ language: e.target.value })} options={LANGS} />
                        </Field>
                        <Field
                            label="System prompt"
                            className="md:col-span-2"
                            aside={`${draft.systemPrompt.length} chars`}
                            hint={
                                <>
                                    Variables: <code className="text-[#A5B4FC]">{"{{persona}}"}</code> <code className="text-[#A5B4FC]">{"{{company}}"}</code>{" "}
                                    <code className="text-[#A5B4FC]">{"{{first_name}}"}</code> <code className="text-[#A5B4FC]">{"{{booking_link}}"}</code>{" "}
                                    <code className="text-[#A5B4FC]">{"{{kb_context}}"}</code>
                                </>
                            }
                        >
                            <Textarea rows={8} value={draft.systemPrompt} onChange={(e) => set({ systemPrompt: e.target.value })} />
                        </Field>
                        {channel === "email" && (
                            <Field label="Email signature" className="md:col-span-2">
                                <Textarea rows={3} value={draft.signature} onChange={(e) => set({ signature: e.target.value })} />
                            </Field>
                        )}
                        <Field label="Booking link" className="md:col-span-2" hint="Used by the {{booking_link}} variable and the “Send booking link” action.">
                            <Input value={draft.bookingLink} onChange={(e) => set({ bookingLink: e.target.value })} />
                        </Field>
                    </div>
                </Card>

                <div className="space-y-5">
                    <Card title="Model" description="LLM used to classify and write replies." icon={Sparkles} accent="#A78BFA">
                        <div className="space-y-4">
                            <Field label="Provider">
                                <Select
                                    value={draft.provider}
                                    onChange={(e) => {
                                        const p = AI_PROVIDERS.find((x) => x.value === e.target.value)!;
                                        set({ provider: p.value, model: p.models[0] });
                                    }}
                                    options={AI_PROVIDERS.map((p) => ({ value: p.value, label: p.label }))}
                                />
                            </Field>
                            <Field label="Model">
                                <Select value={draft.model} onChange={(e) => set({ model: e.target.value })} options={provider.models} />
                            </Field>
                            <Field label="Creativity (temperature)">
                                <Slider value={draft.temperature} min={0} max={1} step={0.1} onChange={(v) => set({ temperature: v })} format={(v) => v.toFixed(1)} />
                            </Field>
                            <Field label="Max reply length (tokens)">
                                <Slider value={draft.maxTokens} min={100} max={1500} step={50} onChange={(v) => set({ maxTokens: v })} />
                            </Field>
                        </div>
                    </Card>

                    <Card title="Guardrails" icon={ShieldCheck} accent="#34D399">
                        <div className="-my-3 divide-y" style={{ borderColor: "var(--line)" }}>
                            <ToggleRow title="Approve first replies" description="A human approves the first AI reply in every new thread." checked={draft.requireApprovalFirst} onChange={(v) => set({ requireApprovalFirst: v })} />
                            <ToggleRow title="Business hours only" description="Queue replies outside working hours." checked={draft.businessHoursOnly} onChange={(v) => set({ businessHoursOnly: v })} />
                        </div>
                        {draft.businessHoursOnly && (
                            <div className="mt-4 grid grid-cols-2 gap-3">
                                <Field label="From">
                                    <Input type="time" value={draft.hoursStart} onChange={(e) => set({ hoursStart: e.target.value })} />
                                </Field>
                                <Field label="To">
                                    <Input type="time" value={draft.hoursEnd} onChange={(e) => set({ hoursEnd: e.target.value })} />
                                </Field>
                                <Field label="Timezone" className="col-span-2">
                                    <Select value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })} options={TIMEZONES} />
                                </Field>
                            </div>
                        )}
                        <div className="mt-4 space-y-4">
                            <Field label="Max AI replies per thread">
                                <Slider value={draft.maxAutoReplies} min={1} max={20} onChange={(v) => set({ maxAutoReplies: v })} />
                            </Field>
                            <Field label="Blocked topics" hint="Comma-separated. The AI hands off instead of answering.">
                                <Input value={draft.blockedTopics} onChange={(e) => set({ blockedTopics: e.target.value })} />
                            </Field>
                        </div>
                    </Card>
                </div>
            </div>

            <Card
                title="Reply triggers"
                description="Rules evaluated top-to-bottom on every inbound reply. The first match decides what the AI does."
                icon={Zap}
                accent="#F59E0B"
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        icon={Plus}
                        onClick={() =>
                            set({
                                triggers: [
                                    ...draft.triggers,
                                    { id: uid("trg"), name: "New trigger", intent: "keyword", keywords: "", action: "auto_reply", prompt: "", delayMinutes: 0, enabled: true },
                                ],
                            })
                        }
                    >
                        Add trigger
                    </Button>
                }
            >
                <div className="space-y-2.5">
                    {draft.triggers.map((t, i) => (
                        <TriggerRow
                            key={t.id}
                            index={i}
                            trigger={t}
                            onChange={(p) => updateTrigger(t.id, p)}
                            onRemove={() => set({ triggers: draft.triggers.filter((x) => x.id !== t.id) })}
                        />
                    ))}
                </div>
            </Card>

            <TestPlayground config={draft} accent={accent} />

            <SaveBar
                onSave={() => {
                    save();
                    toast("AI settings saved", { description: "Prompts and reply triggers are live for this channel." });
                }}
                onReset={dirty ? reset : undefined}
                note={dirty ? "You have unsaved changes." : undefined}
            />
        </div>
    );
}

function TriggerRow({ trigger: t, index, onChange, onRemove }: { trigger: ReplyTrigger; index: number; onChange: (p: Partial<ReplyTrigger>) => void; onRemove: () => void }) {
    const [open, setOpen] = useState(false);
    const intent = INTENTS.find((x) => x.value === t.intent)?.label ?? t.intent;
    const action = TRIGGER_ACTIONS.find((x) => x.value === t.action)?.label ?? t.action;
    return (
        <div className={cx("glass-inset rounded-xl transition-opacity", !t.enabled && "opacity-60")}>
            <div className="flex items-center gap-3 px-3 py-2.5">
                <GripVertical size={14} className="shrink-0" style={{ color: "var(--text-4)" }} />
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-[11px]" style={{ background: "rgba(255,255,255,0.06)", color: "var(--text-3)" }}>
                    {index + 1}
                </span>
                <button type="button" onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-white">{t.name}</span>
                        <span className="block truncate text-[11.5px]" style={{ color: "var(--text-3)" }}>
                            When <span style={{ color: "var(--text-2)" }}>{intent}</span> → <span style={{ color: "var(--text-2)" }}>{action}</span>
                            {t.delayMinutes > 0 && ` · after ${t.delayMinutes} min`}
                        </span>
                    </span>
                    <ChevronDown size={15} className="shrink-0 transition-transform" style={{ color: "var(--text-3)", transform: open ? "rotate(180deg)" : "none" }} />
                </button>
                <Toggle size="sm" checked={t.enabled} onChange={(v) => onChange({ enabled: v })} label={`Enable ${t.name}`} />
            </div>
            {open && (
                <div className="grid gap-4 border-t px-4 py-4 md:grid-cols-2" style={{ borderColor: "var(--line)" }}>
                    <Field label="Trigger name">
                        <Input value={t.name} onChange={(e) => onChange({ name: e.target.value })} />
                    </Field>
                    <Field label="When the reply is…">
                        <Select value={t.intent} onChange={(e) => onChange({ intent: e.target.value })} options={INTENTS} />
                    </Field>
                    {t.intent === "keyword" && (
                        <Field label="Keywords" hint="Comma-separated, case-insensitive." className="md:col-span-2">
                            <Input value={t.keywords} placeholder="price, cost, quote" onChange={(e) => onChange({ keywords: e.target.value })} />
                        </Field>
                    )}
                    <Field label="Then…">
                        <Select value={t.action} onChange={(e) => onChange({ action: e.target.value })} options={TRIGGER_ACTIONS} />
                    </Field>
                    <Field label="Delay before acting (minutes)">
                        <Input type="number" min={0} value={t.delayMinutes} onChange={(e) => onChange({ delayMinutes: Math.max(0, Number(e.target.value)) })} />
                    </Field>
                    <Field label="Instruction for this trigger" className="md:col-span-2" hint="Appended to the system prompt when this trigger fires.">
                        <Textarea rows={3} value={t.prompt} onChange={(e) => onChange({ prompt: e.target.value })} />
                    </Field>
                    <div className="flex justify-end md:col-span-2">
                        <Button variant="danger" size="sm" icon={Trash2} onClick={onRemove}>
                            Delete trigger
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}

/* Lightweight local classifier so users can sanity-check their trigger order before n8n is connected. */
const INTENT_HINTS: Record<string, string[]> = {
    unsubscribe: ["unsubscribe", "stop", "remove me", "opt out", "don't contact"],
    ooo: ["out of office", "on leave", "vacation", "auto-reply", "back on"],
    meeting: ["call", "meeting", "demo", "schedule", "calendar", "slot", "available"],
    pricing: ["price", "pricing", "cost", "quote", "how much", "budget", "plan"],
    not_interested: ["not interested", "no thanks", "no thank you", "not a fit"],
    not_now: ["later", "next quarter", "next month", "not now", "busy right now"],
    objection: ["already use", "too expensive", "competitor", "not sure", "concern"],
    wrong_person: ["wrong person", "not the right", "reach out to", "contact my colleague"],
    question: ["how does", "can you", "does it", "what is", "?"],
    interested: ["interested", "sounds good", "tell me more", "yes", "great"],
};

function classify(text: string, triggers: ReplyTrigger[]) {
    const lower = text.toLowerCase();
    for (const t of triggers) {
        if (!t.enabled) continue;
        if (t.intent === "any") return t;
        if (t.intent === "keyword") {
            const kws = t.keywords.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
            if (kws.some((k) => lower.includes(k))) return t;
            continue;
        }
        if ((INTENT_HINTS[t.intent] ?? []).some((k) => lower.includes(k))) return t;
    }
    return null;
}

function TestPlayground({ config, accent }: { config: AiConfig; accent: string }) {
    const [msg, setMsg] = useState("Hi, this sounds interesting. How much does the Growth plan cost and can we do a quick call next week?");
    const [ran, setRan] = useState(false);
    const match = useMemo(() => (ran ? classify(msg, config.triggers) : null), [ran, msg, config.triggers]);

    return (
        <Card title="Test your triggers" description="Paste a sample inbound reply to see which trigger fires and the prompt that will be sent to the model." icon={FlaskConical} accent={accent}>
            <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-3">
                    <Textarea
                        rows={6}
                        value={msg}
                        onChange={(e) => {
                            setMsg(e.target.value);
                            setRan(false);
                        }}
                    />
                    <Button variant="primary" icon={Wand2} onClick={() => setRan(true)}>
                        Run test
                    </Button>
                </div>
                <div className="glass-inset min-h-[180px] rounded-xl p-4">
                    {!ran ? (
                        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>Results appear here.</p>
                    ) : match ? (
                        <div className="space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <Badge tone="green" dot>Matched</Badge>
                                <span className="text-[13px] font-semibold text-white">{match.name}</span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <Badge tone="violet">{TRIGGER_ACTIONS.find((a) => a.value === match.action)?.label}</Badge>
                                {match.delayMinutes > 0 && (
                                    <Badge tone="slate">
                                        <Clock size={11} /> {match.delayMinutes} min
                                    </Badge>
                                )}
                                <Badge tone="blue">{config.model}</Badge>
                            </div>
                            <div>
                                <p className="sp-eyebrow mb-1.5">Composed prompt</p>
                                <pre className="sp-scroll max-h-40 overflow-auto whitespace-pre-wrap rounded-lg p-3 font-mono text-[11.5px] leading-relaxed" style={{ background: "rgba(0,0,0,0.3)", color: "var(--text-2)" }}>
                                    {config.systemPrompt.replace("{{persona}}", config.persona)}
                                    {"\n\n# Trigger instruction\n"}
                                    {match.prompt || "(none)"}
                                    {"\n\n# Inbound message\n"}
                                    {msg}
                                </pre>
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-2">
                            <Badge tone="amber" dot>No trigger matched</Badge>
                            <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>
                                The reply will be routed to the human inbox. Add an “Any inbound reply” trigger at the bottom as a catch-all.
                            </p>
                        </div>
                    )}
                </div>
            </div>
        </Card>
    );
}
