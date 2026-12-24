"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Bot, ChevronDown, Clock, FlaskConical, GripVertical, Plus, ShieldCheck, Sparkles, Trash2, Wand2, Zap } from "lucide-react";
import { Badge, Button, Card, Field, Input, SaveBar, NumberInput, Select, Slider, Textarea, Toggle, ToggleRow, cx, toast } from "./ui";
import { InfoHoverCard } from "@/components/email/ui/InfoHoverCard";
import { useDraft, uid } from "@/lib/saas/store";
import { matchReplyTrigger } from "@/lib/saas/reply-triggers";
import { AI_PROVIDERS, INTENTS, TRIGGER_ACTIONS, defaultAiConfig } from "@/lib/saas/channels";
import type { AiConfig, Channel, ReplyTrigger } from "@/lib/saas/channels";

type ApprovedWhatsAppTemplate = {
    name: string;
    language: string;
    body_text?: string | null;
};

function templateParamCount(bodyText: string | null | undefined): number {
    const matches = (bodyText ?? "").match(/\{\{\d+\}\}/g) ?? [];
    return matches.reduce((max, token) => {
        const n = Number(token.slice(2, -2));
        return Number.isFinite(n) && n > max ? n : max;
    }, 0);
}

const TONES = ["Friendly & professional", "Formal & concise", "Casual & warm", "Consultative expert", "Direct & confident"];
const LANGS = ["Auto-detect (reply in sender's language)", "English", "Arabic", "Hindi", "Spanish", "French", "German"];
const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Qatar", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Singapore"];

export function AiPrompts({ channel, accent }: { channel: Channel; accent: string }) {
    const { draft, set, save, reset, dirty } = useDraft<AiConfig>(`${channel}.ai`, defaultAiConfig(channel));
    const [approvedTemplates, setApprovedTemplates] = useState<ApprovedWhatsAppTemplate[]>([]);
    // WhatsApp replies run in the app on ScalePods' OpenAI or Anthropic keys (lib/whatsapp/ai-reply.ts)
    const providers = channel === "whatsapp" ? AI_PROVIDERS.filter((p) => p.value === "openai" || p.value === "anthropic") : AI_PROVIDERS;
    const provider = providers.find((p) => p.value === draft.provider) ?? providers[0];

    useEffect(() => {
        if (channel !== "whatsapp") return;
        let cancelled = false;
        fetch("/api/integrations/whatsapp/templates")
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (cancelled || !data) return;
                const rows = Array.isArray(data.templates) ? data.templates : Array.isArray(data) ? data : [];
                const approved = rows
                    .filter((t: { status?: string; name?: string }) => t?.status === "APPROVED" && typeof t?.name === "string")
                    .map((t: { name: string; language?: string; body_text?: string | null }) => ({
                        name: t.name,
                        language: t.language || "en",
                        body_text: t.body_text ?? null,
                    }));
                setApprovedTemplates(approved);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [channel]);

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
                                    Variables: <code className="text-brand">{"{{persona}}"}</code> <code className="text-brand">{"{{company}}"}</code>{" "}
                                    <code className="text-brand">{"{{first_name}}"}</code> <code className="text-brand">{"{{booking_link}}"}</code>{" "}
                                    <code className="text-brand">{"{{kb_context}}"}</code>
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
                    <Card
                        title="Model"
                        description={channel === "whatsapp" ? "WhatsApp replies are written by ScalePods' AI: Anthropic uses Claude Haiku, OpenAI uses its fast model." : "LLM used to classify and write replies."}
                        icon={Sparkles}
                        accent="#8B5CF6"
                    >
                        <div className="space-y-4">
                            <Field label="Provider">
                                <Select
                                    value={draft.provider}
                                    onChange={(e) => {
                                        const p = providers.find((x) => x.value === e.target.value)!;
                                        set({ provider: p.value, model: p.models[0] });
                                    }}
                                    options={providers.map((p) => ({ value: p.value, label: p.label }))}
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

                    <Card title="Guardrails" icon={ShieldCheck} accent="#10B981">
                        <div className="-my-3 divide-y" style={{ borderColor: "var(--line)" }}>
                            <ToggleRow
                                title={channel === "whatsapp" ? "Approve AI replies" : "Approve first replies"}
                                description={
                                    channel === "whatsapp"
                                        ? "On: the AI writes replies for you to send from Messages. Off: it replies by itself when a trigger set to AI auto-reply or Send booking link matches."
                                        : "A human approves the first AI reply in every new thread."
                                }
                                checked={draft.requireApprovalFirst} onChange={(v) => set({ requireApprovalFirst: v })} />
                            <ToggleRow title="Business hours only" description={channel === "whatsapp" ? "Outside these hours the AI doesn't reply by itself." : "Queue replies outside working hours."} checked={draft.businessHoursOnly} onChange={(v) => set({ businessHoursOnly: v })} />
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
                            channel={channel}
                            approvedTemplates={approvedTemplates}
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

function TriggerRow({
    channel,
    approvedTemplates,
    trigger: t,
    index,
    onChange,
    onRemove,
}: {
    channel: Channel;
    approvedTemplates: ApprovedWhatsAppTemplate[];
    trigger: ReplyTrigger;
    index: number;
    onChange: (p: Partial<ReplyTrigger>) => void;
    onRemove: () => void;
}) {
    const [open, setOpen] = useState(false);
    const intent = INTENTS.find((x) => x.value === t.intent)?.label ?? t.intent;
    const action = TRIGGER_ACTIONS.find((x) => x.value === t.action)?.label ?? t.action;
    const isWhatsAppTemplateAction = channel === "whatsapp" && (t.action === "template" || t.action === "schedule_followup");
    const selectedTpl = approvedTemplates.find((tpl) => tpl.name === t.templateName && (!t.templateLanguage || tpl.language === t.templateLanguage)) ?? null;
    const paramCount = templateParamCount(selectedTpl?.body_text);
    const templateValue = t.templateName ? `${t.templateName}::${t.templateLanguage || selectedTpl?.language || "en"}` : "";
    const templateOptions = [
        { value: "", label: approvedTemplates.length ? "Select approved template" : "No approved templates found" },
        ...approvedTemplates.map((tpl) => ({ value: `${tpl.name}::${tpl.language}`, label: `${tpl.name} (${tpl.language})` })),
    ];
    if (t.templateName && !approvedTemplates.some((tpl) => tpl.name === t.templateName)) {
        templateOptions.push({ value: templateValue, label: `${t.templateName} (${t.templateLanguage || "en"})` });
    }
    return (
        <div className={cx("glass-inset rounded-xl transition-[opacity,border-color,background-color] duration-200 ease-out", !t.enabled && "opacity-60")}>
            <div className="flex items-center gap-3 px-3 py-2.5">
                <GripVertical size={14} className="shrink-0" style={{ color: "var(--text-4)" }} />
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-[11px] tabular-nums" style={{ background: "rgb(var(--tint) / 0.06)", color: "var(--text-3)" }}>
                    {index + 1}
                </span>
                <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpen((o) => !o)}
                    className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg py-0.5 text-left transition-transform duration-100 ease-out active:scale-[0.99]"
                >
                    <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-fg transition-colors duration-150 group-hover:text-white">{t.name}</span>
                        <span className="block truncate text-[11.5px] tabular-nums" style={{ color: "var(--text-3)" }}>
                            When <span style={{ color: "var(--text-2)" }}>{intent}</span> → <span style={{ color: "var(--text-2)" }}>{action}</span>
                            {t.delayMinutes > 0 && ` · after ${t.delayMinutes} min`}
                            {isWhatsAppTemplateAction && t.templateName && ` · ${t.templateName}`}
                        </span>
                    </span>
                    <ChevronDown
                        size={15}
                        className="shrink-0 transition-[transform,color] duration-200 ease-out group-hover:text-fg"
                        style={{ color: open ? "var(--text-1)" : "var(--text-3)", transform: open ? "rotate(180deg)" : "rotate(0deg)" }}
                    />
                </button>
                <Toggle size="sm" checked={t.enabled} onChange={(v) => onChange({ enabled: v })} label={`Enable ${t.name}`} />
            </div>
            <div
                aria-hidden={!open}
                inert={!open}
                className={cx(
                    "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
                    !open && "pointer-events-none",
                )}
                style={{ gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }}
            >
                <div className="min-h-0 overflow-hidden">
                <div
                    className="grid gap-4 border-t px-4 py-4 transition-transform duration-200 ease-out motion-reduce:transition-none md:grid-cols-2"
                    style={{ borderColor: "var(--line)", transform: open ? "translateY(0)" : "translateY(-4px)" }}
                >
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
                    <Field
                        label={
                            channel === "whatsapp" ? (
                                <span className="inline-flex items-center gap-1.5">
                                    <span>Then…</span>
                                    <InfoHoverCard
                                        title="Meta's 24-hour messaging window"
                                        description="WhatsApp allows free-form AI replies only within 24 hours of the customer's last inbound message. Outside 24 hours, only an approved WhatsApp template can be delivered."
                                        ariaLabel="Meta 24-hour window rule"
                                    />
                                </span>
                            ) : (
                                "Then…"
                            )
                        }
                    >
                        <Select value={t.action} onChange={(e) => onChange({ action: e.target.value })} options={TRIGGER_ACTIONS} />
                    </Field>
                    <Field label="Delay before acting (minutes)">
                        <NumberInput min={0} max={10080} value={t.delayMinutes} onChange={(v) => onChange({ delayMinutes: v })} />
                    </Field>
                    {isWhatsAppTemplateAction && (
                        <div className="space-y-3 md:col-span-2">
                            <Field
                                label={
                                    <span className="inline-flex items-center gap-1.5">
                                        <span>Approved WhatsApp template</span>
                                        <InfoHoverCard
                                            title="Approved template & variables"
                                            description="Approved templates can be sent anytime—even after the 24-hour customer service window closes—and support lead variables like {{first_name}} and {{company}}."
                                            ariaLabel="Approved WhatsApp template info"
                                        />
                                    </span>
                                }
                                hint={selectedTpl?.body_text ? `Preview: ${selectedTpl.body_text}` : "Only Meta-approved templates can be sent outside the 24-hour window."}
                            >
                                <Select
                                    value={templateValue}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        if (!val) {
                                            onChange({ templateName: undefined, templateLanguage: undefined, templateParams: [] });
                                            return;
                                        }
                                        const [tplName, tplLang] = val.split("::");
                                        onChange({ templateName: tplName, templateLanguage: tplLang || "en" });
                                    }}
                                    options={templateOptions}
                                />
                            </Field>
                            {t.action === "schedule_followup" && !t.templateName && (
                                <div
                                    className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[12px]"
                                    style={{ borderColor: "rgba(245, 158, 11, 0.35)", background: "rgba(245, 158, 11, 0.08)", color: "#FCD34D" }}
                                >
                                    <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                                    <span className="min-w-0">
                                        {t.delayMinutes >= 1440
                                            ? "Delays of 24+ hours fall outside Meta's 24-hour window. Choose an approved template above or this follow-up cannot be sent."
                                            : "No template selected. If the 24-hour customer service window closes before this follow-up is due, it will be handed off instead of sent."}
                                    </span>
                                </div>
                            )}
                            {paramCount > 0 && (
                                <div className="grid gap-3 md:grid-cols-2">
                                    {Array.from({ length: paramCount }, (_, idx) => (
                                        <Field key={idx} label={`Template variable {{${idx + 1}}}`}>
                                            <Input
                                                value={t.templateParams?.[idx] ?? ""}
                                                placeholder={idx === 0 ? "{{first_name}}" : idx === 1 ? "{{company}}" : "Value or {{variable}}"}
                                                onChange={(e) => {
                                                    const next = Array.from({ length: paramCount }, (_, j) => t.templateParams?.[j] ?? "");
                                                    next[idx] = e.target.value;
                                                    onChange({ templateParams: next });
                                                }}
                                            />
                                        </Field>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                    <Field label="Instruction for this trigger" className="md:col-span-2" hint="Appended to the system prompt when this trigger fires.">
                        <Textarea rows={3} value={t.prompt} onChange={(e) => onChange({ prompt: e.target.value })} />
                    </Field>
                    <div className="flex justify-end md:col-span-2">
                        <Button variant="danger" size="sm" icon={Trash2} onClick={onRemove}>
                            Delete trigger
                        </Button>
                    </div>
                </div>
                </div>
            </div>
        </div>
    );
}

function TestPlayground({ config, accent }: { config: AiConfig; accent: string }) {
    const [msg, setMsg] = useState("Hi, this sounds interesting. How much does the Growth plan cost and can we do a quick call next week?");
    const [ran, setRan] = useState(false);
    const match = useMemo(() => (ran ? matchReplyTrigger(msg, config.triggers) : null), [ran, msg, config.triggers]);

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
                                <span className="text-[13px] font-semibold text-fg">{match.name}</span>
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
