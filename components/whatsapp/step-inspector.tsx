"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, MessageSquareText, UploadCloud } from "lucide-react";
import { Badge, Button, Checkbox, EmptyState, Field, Input, Select, Textarea, cx, toast } from "@/components/saas/ui";
import { MessageCanvas, type VariableChip } from "@/components/whatsapp/message-canvas";
import { WaPreview } from "@/components/whatsapp/wa-preview";
import { buildPreviewFromTemplate, parseTemplateComponents } from "@/lib/whatsapp/template-components";
import { leadName, leadOutcome, type DataColumn, type ParamCoverage } from "@/lib/whatsapp/campaign-data";
import { AI_EXAMPLE_MAX, OPTIONAL_BLANK, aiParam, emptyChoice, encodeParamWithEmpty, exampleTags, fieldKey, fillExample, parseParamWithEmpty, type EmptyBehavior } from "@/lib/whatsapp/variables";
import type { Slot } from "@/lib/whatsapp/meta-template";
import type { CampaignAi } from "@/lib/whatsapp/campaign-ai";
import { templateKey, templateTitle } from "@/components/whatsapp/flow-canvas";
import type { EditorStep, EditorTemplate, SampleLead } from "@/components/whatsapp/campaign-editor";
import { AiMark } from '@/components/platform/ai-mark';

/* ───────────── what fills a variable ───────────── */

type Source = { kind: "column"; key: string } | { kind: "text"; text: string } | { kind: "ai"; instruction: string; example: string } | { kind: "none" };

function sourceOf(param: string): { source: Source; onEmpty: EmptyBehavior } {
    const { source, onEmpty } = parseParamWithEmpty(param);
    if (!param || !String(param).trim()) return { source: { kind: "none" }, onEmpty };
    if (source.kind === "ai") return { source: { kind: "ai", instruction: source.instruction, example: source.example ?? "" }, onEmpty };
    const one = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(source.template.trim());
    if (one) return { source: { kind: "column", key: one[1] }, onEmpty };
    return { source: { kind: "text", text: source.template }, onEmpty };
}
function encode(source: Source, onEmpty: EmptyBehavior): string {
    if (source.kind === "none") return "";
    // fixed text never needs an empty rule
    if (source.kind === "text") return source.text;
    return encodeParamWithEmpty(source.kind === "ai" ? aiParam(source.instruction, source.example) : `{{${source.key}}}`, onEmpty);
}

/** What a chip or a closed row says about a variable. */
export function chipFor(param: string, cols: DataColumn[], cov: ParamCoverage | null | undefined): VariableChip {
    if (param === OPTIONAL_BLANK) return { text: "Left empty", state: "set" };
    const { source, onEmpty } = sourceOf(param);
    if (source.kind === "none") return { text: "Choose…", state: "empty" };
    if (source.kind === "text") return { text: source.text, state: "set" };
    const gaps = cov?.missing ? "gaps" : "set";
    if (source.kind === "ai") return source.instruction.trim() || source.example.trim() ? { text: "AI writes it", state: gaps } : { text: "Tell the AI what to write", state: "empty" };
    if (onEmpty.mode === "default" && !onEmpty.value.trim()) return { text: cols.find((c) => c.key === source.key)?.label ?? source.key, state: "empty" };
    return { text: cols.find((c) => c.key === source.key)?.label ?? source.key, state: gaps };
}

/* ───────────── the panel ───────────── */

export function StepInspector({
    step,
    place,
    when,
    index,
    tpl,
    slots,
    templates,
    cols,
    coverage,
    leads,
    leadAt,
    onLead,
    onlySkipped,
    onOnlySkipped,
    whenFor,
    ai,
    campaignId,
    locked,
    onTemplate,
    onParam,
    onKnowledge,
    onUpload,
    view,
}: {
    step: EditorStep;
    /** "Day 3", or its date */
    place: string;
    /** when it goes out, and changing that */
    when?: ReactNode;
    index: number;
    tpl: EditorTemplate | null;
    slots: Slot[];
    templates: EditorTemplate[];
    cols: DataColumn[];
    coverage: ParamCoverage[];
    leads: SampleLead[];
    /** which of the leads is shown */
    leadAt: number;
    onLead: (at: number) => void;
    onlySkipped: boolean;
    onOnlySkipped: (on: boolean) => void;
    /** the hours a lead gets messages, by their own clock */
    whenFor: (lead: SampleLead) => string | null;
    ai: CampaignAi;
    campaignId?: string;
    locked: boolean;
    onTemplate: (key: string) => void;
    onParam: (slot: number, value: string) => void;
    onKnowledge: () => void;
    onUpload: () => void;
    /** one half of the panel; without it both show, one under the other */
    view?: "message" | "preview";
}) {
    const chips = step.params.map((p, k) => chipFor(p, cols, coverage[k]));
    const [open, setOpen] = useState<number | null>(0);
    const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
    const list = useMemo(() => leads.map((lead, at) => ({ lead, at })).filter(({ lead }) => !onlySkipped || !leadOutcome(step.params, lead).sends), [leads, step.params, onlySkipped]);
    const pos = Math.max(0, list.findIndex((l) => l.at === leadAt));
    // the example and the preview speak about the same lead
    const lead = list[pos]?.lead ?? leads[leadAt] ?? leads[0];
    // another template has other variables: start at the first one still to choose
    useEffect(() => {
        const first = chips.findIndex((c) => c.state === "empty");
        setOpen(first < 0 ? 0 : first);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step.template, step.language]);
    const pick = (k: number) => {
        setOpen(k);
        setTimeout(() => rowRefs.current[k]?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 30);
    };
    const parsed = tpl ? parseTemplateComponents(tpl.components, { body_text: tpl.body_text, header_format: tpl.header_format }) : null;
    const several = (name: string) => templates.filter((t) => t.name === name).length > 1;
    const known = !step.template || templates.some((t) => templateKey(t) === templateKey({ name: step.template, language: step.language }));
    return (
        <div className="space-y-4">
            <div>
                <p className="text-[12px] font-medium text-fg-3">
                    {place} · Step {index + 1}
                </p>
                <p className="truncate text-[15px] font-semibold text-fg">{step.template ? templateTitle(step.template) : "New message"}</p>
            </div>
            {/* hidden, not removed, so what's open and what the AI wrote stays when switching */}
            <div className="min-w-0 space-y-4" hidden={view === "preview"}>
                <Field label="Template" hint={tpl && tpl.status !== "APPROVED" ? "Meta is still reviewing this one. The step waits until it's approved." : undefined}>
                    <Select
                        value={step.template ? templateKey({ name: step.template, language: step.language }) : ""}
                        disabled={locked}
                        placeholder="Choose a template"
                        onChange={(e) => onTemplate(e.target.value)}
                        options={[
                            ...(step.template ? [] : [{ value: "", label: templates.length ? "Choose a template" : "No templates yet (WhatsApp settings, Templates)" }]),
                            ...(known ? [] : [{ value: templateKey({ name: step.template, language: step.language }), label: templateTitle(step.template), hint: "Not on this number any more" }]),
                            ...templates.map((t) => ({ value: templateKey(t), label: `${templateTitle(t.name)}${several(t.name) ? ` (${t.language})` : ""}`, hint: [t.status === "APPROVED" ? "Approved" : "In review", t.category?.toLowerCase()].filter(Boolean).join(" · ") })),
                        ]}
                    />
                </Field>
                {when}
                {parsed && (
                    <div className="space-y-2">
                        <MessageCanvas parsed={parsed} slots={slots} chips={chips} active={open} onPick={pick} />
                        {step.params.length === 0 && <p className="text-[12.5px] text-fg-3">This template has no variables, so every lead gets the same message.</p>}
                    </div>
                )}
                {step.params.length > 0 && (
                    <div className="space-y-2">
                        <p className="text-[13px] font-semibold text-fg">What fills each variable</p>
                        {!cols.some((c) => c.filled) && (
                            <button type="button" onClick={onUpload} className="flex w-full items-center gap-2 rounded-xl border border-dashed px-3 py-2.5 text-left text-[12.5px] text-fg-2 transition-colors hover:bg-tint/[0.04]" style={{ borderColor: "var(--line-strong)" }}>
                                <UploadCloud size={15} className="shrink-0" /> Upload your data to choose from its columns
                            </button>
                        )}
                        {step.params.map((p, k) => {
                            const slot = slots[k] ?? { key: `body:${k + 1}`, kind: "body" as const, label: `{{${k + 1}}}` };
                            const isOpen = open === k;
                            return (
                                <div key={`${step.uid}-${step.template}-${k}`} ref={(el) => void (rowRefs.current[k] = el)} className="glass-inset rounded-xl">
                                    <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : k)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left">
                                        <span className={cx("max-w-[45%] shrink-0 truncate text-[12.5px] font-semibold text-fg", slot.kind === "body" && "font-mono")}>{slot.label}</span>
                                        <span className={cx("min-w-0 flex-1 truncate text-right text-[12.5px]", chips[k].state === "empty" ? "text-danger" : chips[k].state === "gaps" ? "text-warning" : "text-fg-3")}>{chips[k].text}</span>
                                        <ChevronDown size={14} className={cx("shrink-0 text-fg-3 transition-transform duration-200", isOpen && "rotate-180")} />
                                    </button>
                                    {isOpen && (
                                        <div className="px-3 pb-3 animate-in fade-in-0 slide-in-from-top-1 duration-150">
                                            <VariableRow slot={slot} value={p} others={step.params.filter((_, i) => i !== k)} cols={cols} leads={leads} lead={lead} coverage={coverage[k] ?? null} onChange={(v) => onParam(k, v)} onKnowledge={onKnowledge} locked={locked} />
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
            <div hidden={view === "message"}>
                <LeadPreview list={list} pos={pos} onIndex={onLead} onlySkipped={onlySkipped} onOnlySkipped={onOnlySkipped} whenFor={whenFor} step={step} tpl={tpl} slots={slots} ai={ai} campaignId={campaignId} />
            </div>
        </div>
    );
}

/**
 * The text of a box while it is typed in. The stored value is trimmed, so a box showing that one
 * would drop every space the moment it is typed.
 */
function useTyped(value: string): [string, (v: string) => void] {
    const [text, setText] = useState(value);
    const [seen, setSeen] = useState(value);
    if (value !== seen) {
        setSeen(value);
        if (value.trim() !== text.trim()) setText(value);
    }
    return [text, setText];
}

/** One value the template needs: where it comes from, and what happens when a lead has none. */
function VariableRow({ slot, value, others, cols, leads, lead, coverage, onChange, onKnowledge, locked }: { slot: Slot; value: string; /** the step's other values */ others: string[]; cols: DataColumn[]; leads: SampleLead[]; lead?: SampleLead; coverage: ParamCoverage | null; onChange: (v: string) => void; onKnowledge: () => void; locked: boolean }) {
    const blank = value === OPTIONAL_BLANK;
    const { source: saved, onEmpty } = sourceOf(blank ? "" : value);
    // "Fixed text" picked but nothing typed yet: keep showing the text box
    const [typing, setTyping] = useState(false);
    // …and text that happens to be exactly {{company}} is still text while it is being typed
    const source: Source = typing ? { kind: "text", text: blank ? "" : value } : saved;
    const [other, setOther] = useTyped(onEmpty.mode === "default" ? onEmpty.value : "");
    const pickValue = source.kind === "column" ? `col:${source.key}` : blank && !typing ? "blank" : source.kind;
    const known = source.kind !== "column" || cols.some((c) => c.key === source.key);
    const total = leads.length;
    // a lead with only one of the two names is greeted by the one they have
    const isName = source.kind === "column" && /^(first|last)_name$/.test(source.key);
    const bothNames = isName && emptyChoice(source.key, others).mode === "skip";
    const options = [
        ...(source.kind === "none" && pickValue === "none" ? [{ value: "none", label: "Choose…" }] : []),
        ...cols.filter((c) => c.filled > 0).map((c) => ({ value: `col:${c.key}`, label: c.label, hint: `${c.filled} of ${total} leads${c.sample ? `, like ${c.sample}` : ""}` })),
        // the AI writes message text; it never makes up links, codes, places or dates
        ...(slot.kind === "body" ? [{ value: "ai", label: "AI writes it", hint: "a different line for each lead" }] : []),
        { value: "text", label: "Fixed text", hint: "the same words for everyone" },
        ...(slot.optional ? [{ value: "blank", label: "Leave empty" }] : []),
        ...(known ? [] : [{ value: pickValue, label: (source as { key: string }).key, hint: "Not in these leads" }]),
        ...cols.filter((c) => !c.filled).map((c) => ({ value: `col:${c.key}`, label: c.label, hint: "Empty for these leads" })),
    ];
    const onPick = (v: string) => {
        const empty: EmptyBehavior = onEmpty.mode === "unset" ? { mode: "skip" } : onEmpty;
        setTyping(v === "text");
        // a column starts with its own choice; text the person typed stays
        const key = v.slice(4);
        const own = source.kind === "column" && encode(source, onEmpty) !== encode(source, emptyChoice(source.key, others)) ? empty : emptyChoice(key, others);
        if (v.startsWith("col:")) onChange(encode({ kind: "column", key }, own));
        else if (v === "text") onChange("");
        else if (v === "ai") onChange(encode({ kind: "ai", instruction: "", example: "" }, empty));
        else if (v === "blank") onChange(OPTIONAL_BLANK);
    };
    return (
        <div className="space-y-3">
            <Select value={pickValue} disabled={locked} onChange={(e) => onPick(e.target.value)} options={options} aria-label={`What fills ${slot.label}`} />
            {source.kind === "text" && (
                <Input value={source.text} disabled={locked} maxLength={250} placeholder={slot.sample ? `Like ${slot.sample}` : slot.kind === "expiry" ? "Like 2027-01-31T18:00+05:30" : "Like ScalePods. Columns work too: {{company}}"} onChange={(e) => (setTyping(true), onChange(e.target.value))} autoFocus={typing && !source.text} aria-label={`Text for ${slot.label}`} />
            )}
            {source.kind === "ai" && <AiFields source={source} cols={cols} lead={lead} locked={locked} onChange={(s) => onChange(encode(s, onEmpty))} onKnowledge={onKnowledge} />}
            {(source.kind === "column" || source.kind === "ai") && (
                <div className="space-y-2">
                    <p className="text-[12px] text-fg-3">{source.kind === "ai" ? "If a detail in your example is missing" : isName ? "If a lead has no name at all" : "If a lead has nothing here"}</p>
                    <Select
                        value={onEmpty.mode}
                        disabled={locked}
                        onChange={(e) => {
                            const m = e.target.value;
                            onChange(encode(source, m === "default" ? { mode: "default", value: onEmpty.mode === "default" ? onEmpty.value : "" } : m === "skip" ? { mode: "skip" } : { mode: "unset" }));
                        }}
                        options={[
                            { value: "skip", label: "Skip that lead" },
                            { value: "default", label: "Use other text" },
                            { value: "unset", label: "Stop me before starting" },
                        ]}
                        aria-label="When it's missing"
                    />
                    {onEmpty.mode === "default" && <Input value={other} disabled={locked} maxLength={250} placeholder={source.kind === "ai" ? "Like your account has a pending balance" : "Like there, or your team"} onChange={(e) => (setOther(e.target.value), onChange(encode(source, { mode: "default", value: e.target.value })))} aria-label="Text to use instead" />}
                    {bothNames && onEmpty.mode !== "default" && <p className="text-[11.5px] text-fg-3">A lead with only one name reads &quot;there&quot; first and then their name, like &quot;Hi there Rahul&quot;.</p>}
                    {source.kind === "ai" && <p className="text-[11.5px] text-fg-3">{onEmpty.mode === "default" && onEmpty.value.trim() ? "This text also goes out if the AI is unavailable." : "If the AI is unavailable, the message waits and tries again in an hour."}</p>}
                </div>
            )}
            {coverage && total > 0 && (source.kind === "column" || (source.kind === "ai" && source.example.trim() !== "")) && <Coverage c={coverage} total={total} mode={onEmpty.mode} />}
        </div>
    );
}

function Coverage({ c, total, mode }: { c: ParamCoverage; total: number; mode: EmptyBehavior["mode"] }) {
    const have = c.ai ? total - c.missing - c.usedDefault : c.filled;
    const pct = Math.round((have / total) * 100);
    return (
        <div>
            <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--line)" }}>
                <div className="h-full rounded-full transition-all duration-300" style={{ width: `${pct}%`, background: pct === 100 ? "#10B981" : "rgb(var(--warning))" }} />
            </div>
            <p className="mt-1 text-[11.5px] text-fg-3">
                {have} of {total} leads have it
                {c.otherName ? `, ${c.otherName} of them by their other name` : ""}
                {c.usedDefault ? `, ${c.usedDefault} get the other text` : ""}
                {c.missing ? `, ${c.missing} ${mode === "unset" ? "have nothing, so Start will stop you" : "will be skipped"}` : ""}
            </p>
        </div>
    );
}

/** What the AI should write, and the example it follows with the lead's own details in it. */
function AiFields({ source, cols, lead, locked, onChange, onKnowledge }: { source: Extract<Source, { kind: "ai" }>; cols: DataColumn[]; lead?: SampleLead; locked: boolean; onChange: (s: Extract<Source, { kind: "ai" }>) => void; onKnowledge: () => void }) {
    const box = useRef<HTMLTextAreaElement>(null);
    const [example, setExample] = useTyped(source.example);
    const [instruction, setInstruction] = useTyped(source.instruction);
    const write = (text: string) => {
        setExample(text);
        onChange({ ...source, example: text });
    };
    const usable = cols.filter((c) => c.filled > 0);
    const tags = exampleTags(source.example);
    const unknown = tags.filter((t) => !usable.some((c) => c.key === t || c.key === fieldKey(t)));
    const filled = lead && source.example.trim() ? fillExample(source.example, lead) : null;
    const add = (key: string) => {
        const el = box.current;
        const at = el?.selectionStart ?? example.length;
        const end = el?.selectionEnd ?? at;
        const before = example.slice(0, at);
        const text = `${before && !/\s$/.test(before) ? " " : ""}{${key}}`;
        const next = `${before}${text}${example.slice(end)}`;
        if (next.length > AI_EXAMPLE_MAX) return;
        write(next);
        setTimeout(() => {
            el?.focus();
            el?.setSelectionRange(at + text.length, at + text.length);
        }, 0);
    };
    return (
        <div className="space-y-3">
            <Field label="Your example" hint="The AI follows its meaning and format, and rewords it for each lead. Amounts, dates and ids are never changed.">
                <textarea
                    ref={box}
                    rows={4}
                    className="sp-input"
                    value={example}
                    disabled={locked}
                    maxLength={AI_EXAMPLE_MAX}
                    placeholder="You have an outstanding balance of {invoice_amount} on our report {invoice_id}, due since {due_date}"
                    onChange={(e) => write(e.target.value)}
                    aria-label="Example for the AI"
                />
            </Field>
            {usable.length > 0 && !locked && (
                <div className="flex max-h-[84px] flex-wrap gap-1.5 overflow-y-auto" aria-label="Add a column to the example">
                    {usable.map((c) => (
                        <button key={c.key} type="button" title={c.sample ? `Like ${c.sample}` : undefined} onClick={() => add(c.key)} className="max-w-[160px] truncate rounded-md border px-2 py-0.5 text-[11.5px] text-fg-2 transition-colors hover:bg-tint/[0.06] hover:text-fg" style={{ borderColor: "var(--line-strong)" }}>
                            + {c.label}
                        </button>
                    ))}
                </div>
            )}
            {unknown.length > 0 && (
                <p className="text-[12px] text-warning">
                    {unknown.map((t) => `{${t}}`).join(", ")} {unknown.length === 1 ? "isn't a column" : "aren't columns"} in these leads.
                </p>
            )}
            {filled && lead && !filled.missing.length && (
                <p className="rounded-lg px-2.5 py-2 text-[12px] leading-[18px] text-fg-2" style={{ background: "var(--line)" }}>
                    <span className="text-fg-3">With {leadName(lead)}&apos;s details: </span>
                    {filled.text}
                </p>
            )}
            <Field label="Anything else the AI should know">
                <Textarea rows={2} disabled={locked} value={instruction} maxLength={500} placeholder="Like: be polite, and mention we can help with a payment plan" onChange={(e) => (setInstruction(e.target.value), onChange({ ...source, instruction: e.target.value }))} aria-label="Instructions for the AI" />
            </Field>
            <button type="button" onClick={onKnowledge} className="flex items-center gap-1.5 text-[12px] text-fg-2 underline-offset-2 hover:underline">
                <AiMark size={12} /> Choose what the AI knows
            </button>
        </div>
    );
}

/* ───────────── preview ───────────── */

/** The message as one lead will get it, stepping through the real leads. AI lines are written on request. */
function LeadPreview({ list, pos, onIndex, onlySkipped, onOnlySkipped, whenFor, step, tpl, slots, ai, campaignId }: { list: { lead: SampleLead; at: number }[]; pos: number; onIndex: (i: number) => void; onlySkipped: boolean; onOnlySkipped: (on: boolean) => void; whenFor: (lead: SampleLead) => string | null; step: EditorStep; tpl: EditorTemplate | null; slots: Slot[]; ai: CampaignAi; campaignId?: string }) {
    const [written, setWritten] = useState<Record<string, string[]>>({});
    const [busy, setBusy] = useState(false);
    const params = step.params;
    const lead = list[pos]?.lead;
    const outcome = lead ? leadOutcome(params, lead) : null;
    const usesAi = Boolean(outcome?.cells.some((c) => c.state === "ai"));
    const cacheKey = lead ? JSON.stringify([lead.id, step.template, step.language, params, ai]) : "";
    const lines = written[cacheKey];
    const bare = (s: string) => s.replace(/[\s.,!?;:]+$/, "").trim();
    const copied = Boolean(lines && outcome?.cells.some((c) => c.state === "ai" && c.value) && outcome.cells.every((c, k) => c.state !== "ai" || bare(lines[k] ?? "") === bare(c.value)));
    const name = (k: number) => slots[k]?.label ?? `{{${k + 1}}}`;
    const values = outcome ? outcome.cells.map((c, k) => (lines?.[k] ?? (c.state === "ai" ? c.value || `AI line for ${name(k)}` : c.value || name(k)))) : params.map((_, k) => name(k));
    const parsed = tpl ? parseTemplateComponents(tpl.components, { body_text: tpl.body_text, header_format: tpl.header_format }) : null;
    const write = async () => {
        if (!lead) return;
        setBusy(true);
        try {
            const res = await fetch("/api/whatsapp/campaigns/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ template: step.template, language: step.language, params, lead_ids: [lead.id], ai, ...(campaignId ? { campaign_id: campaignId } : {}) }) });
            const j = await res.json().catch(() => ({}));
            const row = j.previews?.[0];
            if (!res.ok || !row?.values) throw new Error(j.error || row?.error || "The AI couldn't write it just now.");
            setWritten((w) => ({ ...w, [cacheKey]: row.values }));
        } catch (e: any) {
            toast("Couldn't write the AI line", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };
    if (!tpl) return <EmptyState flat icon={MessageSquareText} title="Pick a template" description="The message shows here as each lead will get it." />;
    return (
        <div className="space-y-3 border-t pt-4" style={{ borderColor: "var(--line)" }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[13px] font-semibold text-fg">Preview for a real lead</p>
                <Checkbox checked={onlySkipped} onChange={onOnlySkipped} label="Only skipped" />
            </div>
            {!lead ? (
                <p className="text-[12.5px] text-fg-3">{onlySkipped ? "No lead is skipped at this step." : "No leads to preview yet."}</p>
            ) : (
                <>
                    <div className="flex items-center justify-between gap-2">
                        {/* with one lead there is nothing to move to, so no arrows that look broken */}
                        {list.length > 1 ? <Button size="sm" variant="secondary" icon={ChevronLeft} onClick={() => onIndex(list[(pos + list.length - 1) % list.length].at)} aria-label="Previous lead" /> : <span />}
                        <div className="min-w-0 text-center">
                            <p className="truncate text-[13px] font-medium text-fg">{leadName(lead)}</p>
                            <p className="text-[11.5px] text-fg-3">
                                {list.length > 1 ? `${pos + 1} of ${list.length}` : onlySkipped ? "The only skipped lead" : "The only lead here"}
                                {lead.phone_e164 ? ` · ${lead.phone_e164}` : ""}
                            </p>
                        </div>
                        {list.length > 1 ? <Button size="sm" variant="secondary" icon={ChevronRight} onClick={() => onIndex(list[(pos + 1) % list.length].at)} aria-label="Next lead" /> : <span />}
                    </div>
                    {list.length === 1 && !onlySkipped && <p className="text-center text-[11.5px] text-fg-3">To preview other people, add leads that have a phone number.</p>}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        {outcome?.sends ? (
                            <Badge tone="green" dot>
                                Sends{outcome.cells.some((c) => c.state === "default") ? " with the other text" : ""}
                            </Badge>
                        ) : (
                            <Badge tone="amber" dot>
                                Skipped: {outcome?.reason}
                            </Badge>
                        )}
                        {usesAi && outcome?.sends && (
                            <Button size="sm" variant="secondary" icon={AiMark} loading={busy} onClick={write}>
                                {lines ? "Write it again" : "Write it for this lead"}
                            </Button>
                        )}
                    </div>
                    {outcome?.sends && whenFor(lead) && <p className="text-[12px] text-fg-3">{whenFor(lead)}.</p>}
                    {parsed && <WaPreview {...buildPreviewFromTemplate(parsed, values)} />}
                    {usesAi && <p className="text-[11.5px] text-fg-3">{copied ? "The AI kept your example as it is for this lead." : lines ? "Written by the AI just now. The wording can differ a little when it sends." : "The AI writes its line when the message goes out."}</p>}
                </>
            )}
        </div>
    );
}
