"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { Button, Field, Input, NumberInput, SaveBar, Select, Textarea, Toggle, ToggleRow, cx, toast } from "./ui";
import { useDraft, uid } from "@/lib/saas/store";
import { matchReplyTrigger } from "@/lib/saas/reply-triggers";
import { defaultAiConfig } from "@/lib/saas/channels";
import type { AiConfig, ReplyTrigger } from "@/lib/saas/channels";

/**
 * How the AI answers WhatsApp replies, in everyday words. Saved as "whatsapp.ai" and read by
 * lib/whatsapp/ai-reply.ts on ScalePods' OpenAI or Anthropic keys.
 */
const TONES = ["Friendly & professional", "Formal & concise", "Casual & warm", "Consultative expert", "Direct & confident"];
const LANGS = [
    { value: "Auto-detect (reply in sender's language)", label: "Same language as the customer" },
    ...["English", "Arabic", "Hindi", "Spanish", "French", "German"].map((l) => ({ value: l, label: l })),
];
const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Qatar", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Singapore"];
const PROVIDERS = [
    { value: "openai", label: "OpenAI", model: "gpt-4.1-mini" },
    { value: "anthropic", label: "Anthropic (Claude)", model: "claude-haiku-5-5" },
];
/** maxTokens presets; a reply is at most about twice this many characters */
const LENGTHS = [
    { value: 150, label: "Short" },
    { value: 300, label: "Medium" },
    { value: 600, label: "Long" },
];
const WHEN = [
    { value: "interested", label: "Sounds interested" },
    { value: "meeting", label: "Asks for a call or demo" },
    { value: "pricing", label: "Asks about price" },
    { value: "question", label: "Asks a question" },
    { value: "objection", label: "Has a doubt or concern" },
    { value: "not_now", label: "Says not now" },
    { value: "not_interested", label: "Says no" },
    { value: "unsubscribe", label: "Asks you to stop" },
    { value: "ooo", label: "Sends an automatic “away” reply" },
    { value: "wrong_person", label: "Says it's the wrong person" },
    { value: "keyword", label: "Uses certain words" },
    { value: "any", label: "Writes anything else" },
];
const THEN = [
    { value: "auto_reply", label: "AI replies" },
    { value: "draft", label: "AI writes a reply for you to check" },
    { value: "book_meeting", label: "AI sends your booking link" },
    { value: "handoff", label: "Your team takes over" },
    { value: "stop", label: "Stop messaging them" },
];
/** saved actions that don't do anything on WhatsApp yet: the message waits for a person */
const LEFT_TO_TEAM = ["schedule_followup", "template"];

const whenLabel = (t: ReplyTrigger) => WHEN.find((x) => x.value === t.intent)?.label ?? t.intent;
const thenLabel = (action: string) => THEN.find((x) => x.value === action)?.label ?? (LEFT_TO_TEAM.includes(action) ? "Nothing; your team answers" : action);

/** One part of the settings: what it is on the left, the fields on the right. */
function Part({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) {
    return (
        <section className="grid gap-x-8 gap-y-3 px-4 py-5 sm:px-5 lg:grid-cols-[220px_minmax(0,1fr)]">
            <div>
                <h3 className="text-[14px] font-semibold text-fg">{title}</h3>
                {text && <p className="mt-1 text-[12.5px] leading-relaxed text-fg-3">{text}</p>}
            </div>
            <div className="min-w-0 space-y-4">{children}</div>
        </section>
    );
}

export function AiPrompts() {
    const { draft, set, save, reset, dirty } = useDraft<AiConfig>("whatsapp.ai", defaultAiConfig("whatsapp"));
    const updateTrigger = (id: string, p: Partial<ReplyTrigger>) => set({ triggers: draft.triggers.map((t) => (t.id === id ? { ...t, ...p } : t)) });
    const zones = TIMEZONES.includes(draft.timezone) ? TIMEZONES : [draft.timezone, ...TIMEZONES];

    return (
        <div className="space-y-5">
            <div className="glass divide-y divide-tint/[0.08] rounded-lg">
                <Part title="Who's replying" text="How the AI introduces itself and sounds.">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Name and role" className="sm:col-span-2">
                            <Input value={draft.persona} onChange={(e) => set({ persona: e.target.value })} placeholder="Sarah, Sales" />
                        </Field>
                        <Field label="Tone">
                            <Select value={draft.tone} onChange={(e) => set({ tone: e.target.value })} options={TONES} />
                        </Field>
                        <Field label="Language">
                            <Select value={draft.language} onChange={(e) => set({ language: e.target.value })} options={LANGS} />
                        </Field>
                    </div>
                </Part>

                <Part title="Instructions" text="Write it as you would brief a new salesperson.">
                    <Field
                        label="What the AI should do"
                        hint={
                            <>
                                Words in double brackets are filled in for you: <code>{"{{persona}}"}</code> the name above, <code>{"{{company}}"}</code> your company,{" "}
                                <code>{"{{first_name}}"}</code> the customer, <code>{"{{booking_link}}"}</code> your booking link, <code>{"{{kb_context}}"}</code> what the AI knows.
                            </>
                        }
                    >
                        <Textarea rows={6} value={draft.systemPrompt} onChange={(e) => set({ systemPrompt: e.target.value })} />
                    </Field>
                    <Field label="Your booking link" hint="Where customers can pick a time to talk. Leave the example as it is if you don't have one.">
                        <Input value={draft.bookingLink} onChange={(e) => set({ bookingLink: e.target.value })} />
                    </Field>
                    <Field label="Topics to avoid" hint="Separate with commas. If someone asks, the AI says a colleague will follow up.">
                        <Input value={draft.blockedTopics} onChange={(e) => set({ blockedTopics: e.target.value })} />
                    </Field>
                </Part>

                <Part title="Sending" text="When the AI may send without you.">
                    <div className="-my-3 divide-y divide-tint/[0.08]">
                        <ToggleRow
                            title="Check replies before they're sent"
                            description="On: the AI writes each reply and you send it from Conversations. Off: the AI sends by itself, following the rules below."
                            checked={draft.requireApprovalFirst}
                            onChange={(v) => set({ requireApprovalFirst: v })}
                        />
                        <ToggleRow title="Only send by itself in office hours" description="Outside these hours, replies wait for you." checked={draft.businessHoursOnly} onChange={(v) => set({ businessHoursOnly: v })} />
                    </div>
                    {draft.businessHoursOnly && (
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Field label="From">
                                <Input type="time" value={draft.hoursStart} onChange={(e) => set({ hoursStart: e.target.value })} />
                            </Field>
                            <Field label="To">
                                <Input type="time" value={draft.hoursEnd} onChange={(e) => set({ hoursEnd: e.target.value })} />
                            </Field>
                            <Field label="Time zone">
                                <Select value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })} options={zones} />
                            </Field>
                        </div>
                    )}
                    <div className="flex flex-wrap gap-x-8 gap-y-4 pt-3">
                        <Field label="AI replies per person, per day" className="w-[220px]" hint="After that, your team takes over.">
                            <NumberInput min={1} max={20} value={draft.maxAutoReplies} onChange={(v) => set({ maxAutoReplies: v })} aria-label="AI replies per person, per day" />
                        </Field>
                        <Field label="Reply length" hint={`Up to about ${draft.maxTokens * 2} characters.`}>
                            <div className="sp-tabs" role="radiogroup" aria-label="Reply length">
                                {LENGTHS.map((l) => (
                                    <button key={l.value} type="button" role="radio" aria-checked={draft.maxTokens === l.value} className="sp-tab" data-active={draft.maxTokens === l.value} onClick={() => set({ maxTokens: l.value })}>
                                        {l.label}
                                    </button>
                                ))}
                            </div>
                        </Field>
                        <Field label="Which AI writes" className="w-[220px]">
                            <Select
                                value={draft.provider}
                                onChange={(e) => set({ provider: e.target.value, model: PROVIDERS.find((p) => p.value === e.target.value)!.model })}
                                options={PROVIDERS.map((p) => ({ value: p.value, label: p.label }))}
                            />
                        </Field>
                    </div>
                </Part>
            </div>

            <div className="glass rounded-lg">
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
                    <div>
                        <h3 className="text-[14px] font-semibold text-fg">When a customer replies</h3>
                        <p className="mt-0.5 text-[12.5px] text-fg-3">The AI reads these from the top and follows the first one that fits.</p>
                    </div>
                    <Button
                        size="sm"
                        variant="secondary"
                        icon={Plus}
                        onClick={() => set({ triggers: [...draft.triggers, { id: uid("trg"), name: "New rule", intent: "keyword", keywords: "", action: "draft", prompt: "", delayMinutes: 0, enabled: true }] })}
                    >
                        Add a rule
                    </Button>
                </div>
                <div className="divide-y divide-tint/[0.08] border-t border-tint/[0.08]">
                    {draft.triggers.map((t, i) => (
                        <RuleRow key={t.id} index={i} trigger={t} onChange={(p) => updateTrigger(t.id, p)} onRemove={() => set({ triggers: draft.triggers.filter((x) => x.id !== t.id) })} />
                    ))}
                    {draft.triggers.length === 0 && <p className="px-5 py-4 text-[12.5px] text-fg-3">No rules, so the AI doesn&apos;t reply. Your team answers from Conversations.</p>}
                </div>
            </div>

            <TryIt config={draft} />

            <SaveBar
                onSave={() => {
                    save();
                    toast("Saved", { description: "The AI uses these from the next message." });
                }}
                onReset={dirty ? reset : undefined}
                note={dirty ? "You have unsaved changes." : undefined}
            />
        </div>
    );
}

function RuleRow({ trigger: t, index, onChange, onRemove }: { trigger: ReplyTrigger; index: number; onChange: (p: Partial<ReplyTrigger>) => void; onRemove: () => void }) {
    const [open, setOpen] = useState(false);
    const left = LEFT_TO_TEAM.includes(t.action) ? t.action : "schedule_followup";
    return (
        <div className={cx(!t.enabled && "opacity-55")}>
            <div className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <span className="w-4 shrink-0 text-[12px] tabular-nums text-fg-3">{index + 1}</span>
                <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <span className="min-w-0 flex-1 text-[13px] text-fg-3">
                        If they <span className="font-medium text-fg">{whenLabel(t).replace(/^./, (c) => c.toLowerCase())}</span>: <span className="text-fg-2">{thenLabel(t.action)}</span>
                        {t.delayMinutes > 0 && `, after ${t.delayMinutes} min`}
                    </span>
                    <ChevronDown size={15} className={cx("shrink-0 text-fg-3 transition-transform", open && "rotate-180")} />
                </button>
                <Toggle size="sm" checked={t.enabled} onChange={(v) => onChange({ enabled: v })} label={`Use the rule ${t.name}`} />
            </div>
            {open && (
                <div className="grid gap-4 bg-tint/[0.03] px-4 py-4 sm:px-12 md:grid-cols-2">
                    <Field label="If they…">
                        <Select value={t.intent} onChange={(e) => onChange({ intent: e.target.value })} options={WHEN} />
                    </Field>
                    <Field label="Then">
                        <Select value={t.action} onChange={(e) => onChange({ action: e.target.value })} options={[...THEN, { value: left, label: "Nothing; your team answers" }]} />
                    </Field>
                    {t.intent === "keyword" && (
                        <Field label="Words to look for" hint="Separate with commas. Capitals don't matter." className="md:col-span-2">
                            <Input value={t.keywords} placeholder="price, cost, quote" onChange={(e) => onChange({ keywords: e.target.value })} />
                        </Field>
                    )}
                    <Field label="Rule name">
                        <Input value={t.name} onChange={(e) => onChange({ name: e.target.value })} />
                    </Field>
                    <Field label="Wait before replying (minutes)">
                        <NumberInput min={0} max={10080} value={t.delayMinutes} onChange={(v) => onChange({ delayMinutes: v })} />
                    </Field>
                    <Field label="Extra instruction for this case" className="md:col-span-2">
                        <Textarea rows={3} value={t.prompt} onChange={(e) => onChange({ prompt: e.target.value })} />
                    </Field>
                    <div className="flex justify-end md:col-span-2">
                        <Button variant="danger" size="sm" icon={Trash2} onClick={onRemove}>
                            Delete rule
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}

function TryIt({ config }: { config: AiConfig }) {
    const [msg, setMsg] = useState("");
    const [checked, setChecked] = useState(false);
    const match = useMemo(() => (checked ? matchReplyTrigger(msg, config.triggers) : null), [checked, msg, config.triggers]);
    const action = match && config.requireApprovalFirst && (match.action === "auto_reply" || match.action === "book_meeting") ? "draft" : match?.action;

    return (
        <div className="glass rounded-lg">
            <Part title="Try a message" text="See which rule a customer's message would follow. Nothing is sent.">
                <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                        value={msg}
                        placeholder="How much does it cost?"
                        aria-label="A customer's message"
                        onChange={(e) => {
                            setMsg(e.target.value);
                            setChecked(false);
                        }}
                        onKeyDown={(e) => e.key === "Enter" && msg.trim() && setChecked(true)}
                    />
                    <Button variant="secondary" disabled={!msg.trim()} onClick={() => setChecked(true)}>
                        Check
                    </Button>
                </div>
                {checked && (
                    <p className="text-[13px] text-fg" role="status">
                        {match ? (
                            <>
                                Rule “{match.name}”: {thenLabel(action!)}.
                            </>
                        ) : (
                            "No rule fits, so your team answers it."
                        )}
                        <span className="block text-[12px] text-fg-3">This checks the words only. Real messages are also read by AI, so the result can differ.</span>
                    </p>
                )}
            </Part>
        </div>
    );
}
