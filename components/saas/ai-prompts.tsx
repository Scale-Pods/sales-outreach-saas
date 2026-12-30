"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { Button, Field, Input, NumberInput, SaveBar, Select, Textarea, Toggle, ToggleRow, cx, toast } from "./ui";
import { useDraft, usePersistentState, uid } from "@/lib/saas/store";
import { BUSINESS_PROFILE_KEY, COPILOT_PATH, type BusinessSharing } from "@/lib/ai/business-profile";
import { defaultAiConfig } from "@/lib/saas/channels";
import type { AiConfig, ReplyTrigger } from "@/lib/saas/channels";
import { TestChat } from "@/components/whatsapp/test-chat";
import { addLesson } from "@/lib/agents/reply-lessons";
import { FollowUpWait, TemplateFields, useRuleTemplates, type RuleTemplateRow } from "@/components/whatsapp/rule-template-fields";
import { TEXT_FOLLOWUP_MAX_MINUTES, ruleReady, waitWords } from "@/lib/whatsapp/rule-wait";
import { MAX } from '@/lib/validation/limits';
import { DEFAULT_HOLDING_MESSAGE, HOLDING_MAX_CHARS } from "@/lib/agents/reply-policy";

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
    { value: "interested", label: "Sound interested" },
    { value: "meeting", label: "Ask for a call or demo" },
    { value: "pricing", label: "Ask about price" },
    { value: "question", label: "Ask a question" },
    { value: "objection", label: "Have a doubt or concern" },
    { value: "not_now", label: "Say not now" },
    { value: "not_interested", label: "Say no" },
    { value: "unsubscribe", label: "Ask you to stop" },
    { value: "ooo", label: "Send an automatic “away” reply" },
    { value: "wrong_person", label: "Say it's the wrong person" },
    { value: "keyword", label: "Use certain words" },
    { value: "any", label: "Write anything else" },
];
const THEN = [
    { value: "auto_reply", label: "AI replies" },
    { value: "draft", label: "AI writes a reply for you to check" },
    { value: "book_meeting", label: "AI sends your booking link" },
    { value: "template", label: "Send an approved template" },
    { value: "schedule_followup", label: "Follow up later" },
    { value: "handoff", label: "Your team takes over" },
    { value: "stop", label: "Stop messaging them" },
];

/** What a template or follow-up rule still lacks; until then the message is left to the team. */
function missing(t: ReplyTrigger): string {
    if (t.action === "template" && !t.templateName) return "Choose a template. Until then these are handled like messages no rule covers.";
    if (t.action !== "schedule_followup" || ruleReady(t)) return "";
    if (!t.delayMinutes) return "Set how long to wait. Until then these are handled like messages no rule covers.";
    if (!t.templateName && t.delayMinutes > TEXT_FOLLOWUP_MAX_MINUTES) return "Longer than 23 hours 55 minutes needs a template, because WhatsApp delivers other messages only within 24 hours of theirs.";
    return "Wait 30 days at most. Until then these are handled like messages no rule covers.";
}

const OTHER = [
    { value: "reply", label: "AI replies" },
    { value: "draft", label: "AI writes a reply for you to check" },
    { value: "silent", label: "No reply, tell your team" },
];

const whenLabel = (t: ReplyTrigger) => WHEN.find((x) => x.value === t.intent)?.label ?? t.intent;
const thenLabel = (action: string) => THEN.find((x) => x.value === action)?.label ?? action;

/** One part of the settings: what it is on the left, the fields on the right. */
function Part({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) {
    return (
        <section className="grid gap-x-8 gap-y-3 py-5 first:pt-0 lg:grid-cols-[220px_minmax(0,1fr)]">
            <div>
                <h3 className="text-[14px] font-semibold text-fg">{title}</h3>
                {text && <p className="mt-1 text-[12.5px] leading-relaxed text-fg-3">{text}</p>}
            </div>
            <div className="min-w-0 space-y-4">{children}</div>
        </section>
    );
}

/** `floatingSave={false}` puts the save bar at the end of the page, for pages with other settings tabs that do. */
export function AiPrompts({ floatingSave = true }: { floatingSave?: boolean }) {
    const [profile, , , ready] = usePersistentState<BusinessSharing>(BUSINESS_PROFILE_KEY, { whatsapp: null });
    // the form starts once we know whether the business profile fills its gaps
    if (!ready) return <p className="text-[13px] text-fg-3">Loading…</p>;
    return <ReplySettings shared={profile.whatsapp === true} floatingSave={floatingSave} />;
}

const FROM_PROFILE = { value: "", label: "Same as Your business" };

function ReplySettings({ shared, floatingSave }: { shared: boolean; floatingSave: boolean }) {
    const starting = defaultAiConfig("whatsapp");
    const { draft, set, save, saveOnly, reset, dirty } = useDraft<AiConfig>("whatsapp.ai", shared ? { ...starting, tone: "" } : starting);
    const tones = shared || !draft.tone ? [FROM_PROFILE, ...TONES.map((t) => ({ value: t, label: t }))] : TONES;
    const updateTrigger = (id: string, p: Partial<ReplyTrigger>) => set({ triggers: draft.triggers.map((t) => (t.id === id ? { ...t, ...p } : t)) });
    const templates = useRuleTemplates();
    const zones = TIMEZONES.includes(draft.timezone) ? TIMEZONES : [draft.timezone, ...TIMEZONES];

    return (
        <div className="space-y-5">
            <div className="sp-panel divide-y divide-tint/[0.08] px-4 sm:px-5">
                <Part
                    title="Who's replying"
                    text={
                        <>
                            How the AI introduces itself and sounds.{" "}
                            {shared ? "Your company, offer and tone come from " : "Company details shared with email are in "}
                            <a className="text-brand hover:underline" href={`${COPILOT_PATH}#business`}>
                                Your business
                            </a>
                            {shared ? " unless you fill them in here." : "."}
                        </>
                    }
                >
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Name and role" className="sm:col-span-2">
                            <Input value={draft.persona} onChange={(e) => set({ persona: e.target.value })} placeholder="Sarah, Sales" />
                        </Field>
                        <Field label="Tone">
                            <Select value={draft.tone} onChange={(e) => set({ tone: e.target.value })} options={tones} />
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
                    <Field
                        label="Your booking link"
                        hint={
                            shared
                                ? "Leave the example as it is to use the link from Your business."
                                : "Where customers can pick a time to talk. Leave the example as it is if you don't have one."
                        }
                    >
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
                            description="On: replies, templates and follow-ups wait in Conversations for you to send. Off: they go by themselves, following the rules below."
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
                        <Field label="AI replies per person, per day" className="w-[220px]" hint="After that, your team answers until the 24 hours pass.">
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
                    <div className="grid gap-4 pt-1 sm:grid-cols-[220px_minmax(0,1fr)]">
                        <Field label="Messages no rule covers" hint="Like a plain hello.">
                            <Select value={draft.otherMessages ?? "reply"} onChange={(e) => set({ otherMessages: e.target.value as AiConfig["otherMessages"] })} options={OTHER} />
                        </Field>
                        <Field
                            label="While a message waits for your team"
                            hint="Sent once a day per person, so nobody is left without an answer. Empty sends nothing. Not sent while you check replies first, or outside office hours."
                        >
                            <Input value={draft.holdingMessage ?? DEFAULT_HOLDING_MESSAGE} maxLength={HOLDING_MAX_CHARS} onChange={(e) => set({ holdingMessage: e.target.value })} placeholder="Nothing is sent" />
                        </Field>
                    </div>
                </Part>
            </div>

            <div className="sp-block">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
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
                        <RuleRow key={t.id} index={i} trigger={t} templates={templates} approval={draft.requireApprovalFirst} onChange={(p) => updateTrigger(t.id, p)} onRemove={() => set({ triggers: draft.triggers.filter((x) => x.id !== t.id) })} />
                    ))}
                    {draft.triggers.length === 0 && <p className="py-4 text-[12.5px] text-fg-3">No rules, so every message is handled as “Messages no rule covers” says.</p>}
                </div>
            </div>

            <TestChat
                config={draft}
                onKeep={(line, saveNow) => {
                    const systemPrompt = addLesson(draft.systemPrompt, line, 4000);
                    if (!systemPrompt) return "full";
                    // saving never-saved settings would switch automatic replies on, so that stays their press
                    if (!saveNow) {
                        set({ systemPrompt });
                        return "added";
                    }
                    saveOnly({ systemPrompt });
                    return "saved";
                }}
            />

            <SaveBar
                floating={floatingSave}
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

function RuleRow({ trigger: t, index, templates, approval, onChange, onRemove }: { trigger: ReplyTrigger; index: number; templates: RuleTemplateRow[] | null; approval: boolean; onChange: (p: Partial<ReplyTrigger>) => void; onRemove: () => void }) {
    const [open, setOpen] = useState(false);
    const followUp = t.action === "schedule_followup";
    const usesTemplate = followUp || t.action === "template";
    const lacks = missing(t);
    return (
        <div className={cx(!t.enabled && "opacity-55")}>
            <div className="flex items-center gap-3 py-3">
                <span className="w-4 shrink-0 text-[12px] tabular-nums text-fg-3">{index + 1}</span>
                <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <span className="min-w-0 flex-1 text-[13px] text-fg-3">
                        If they <span className="font-medium text-fg">{whenLabel(t).replace(/^./, (c) => c.toLowerCase())}</span>: <span className="text-fg-2">{thenLabel(t.action)}</span>
                        {t.delayMinutes > 0 && `, after ${waitWords(t.delayMinutes)}`}
                        {lacks && <span className="text-amber-500"> (not set up yet)</span>}
                    </span>
                    <ChevronDown size={15} className={cx("shrink-0 text-fg-3 transition-transform", open && "rotate-180")} />
                </button>
                <Toggle
                    size="sm"
                    checked={lacks ? false : t.enabled}
                    disabled={Boolean(lacks)}
                    onChange={(v) => {
                        if (!lacks) onChange({ enabled: v });
                    }}
                    label={`Use the rule ${t.name}`}
                />
            </div>
            {open && (
                <div className="grid gap-4 bg-tint/[0.03] px-3 py-4 sm:px-7 md:grid-cols-2">
                    <Field label="If they…">
                        <Select value={t.intent} onChange={(e) => onChange({ intent: e.target.value })} options={WHEN} />
                    </Field>
                    <Field label="Then">
                        <Select value={t.action} onChange={(e) => onChange({ action: e.target.value })} options={THEN} />
                    </Field>
                    {t.intent === "keyword" && (
                        <Field label="Words to look for" hint="Separate with commas. Capitals don't matter." className="md:col-span-2">
                            <Input value={t.keywords} placeholder="price, cost, quote" onChange={(e) => onChange({ keywords: e.target.value })} />
                        </Field>
                    )}
                    <Field label="Rule name">
                        <Input value={t.name} maxLength={MAX.name} onChange={(e) => onChange({ name: e.target.value })} />
                    </Field>
                    {followUp ? (
                        <FollowUpWait minutes={t.delayMinutes} onChange={(v) => onChange({ delayMinutes: v })} />
                    ) : (
                        <Field label="Wait before replying (minutes)">
                            <NumberInput min={0} max={10080} value={t.delayMinutes} onChange={(v) => onChange({ delayMinutes: v })} />
                        </Field>
                    )}
                    {usesTemplate && <TemplateFields trigger={t} templates={templates} onChange={onChange} />}
                    {lacks && <p className="text-[12px] text-amber-500 md:col-span-2">{lacks}</p>}
                    {followUp && !lacks && (
                        <p className="text-[12px] text-fg-3 md:col-span-2">
                            Nothing is sent right away. The follow-up is dropped if they write again first.
                            {approval ? (t.templateName ? " When it's due it waits for your OK." : " When it's due it waits for your OK, and you have until 24 hours after their message.") : ""}
                        </p>
                    )}
                    {t.action !== "template" && !(followUp && t.templateName) && (
                        <Field label="Extra instruction for this case" className="md:col-span-2">
                            <Textarea rows={3} value={t.prompt} onChange={(e) => onChange({ prompt: e.target.value })} />
                        </Field>
                    )}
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
