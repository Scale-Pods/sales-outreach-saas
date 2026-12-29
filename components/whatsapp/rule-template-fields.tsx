"use client";

import { useEffect, useState } from "react";
import { Field, Input, NumberInput, Select } from "@/components/saas/ui";
import type { ReplyTrigger } from "@/lib/saas/channels";
import { rowSlots, sendBlockers, type RawMetaComponent } from "@/lib/whatsapp/meta-template";
import { templatePreview } from "@/lib/whatsapp/rule-wait";
import { EMPTY_DEFAULT_MARKER, parseParamWithEmpty } from "@/lib/whatsapp/variables";

/** The template and the wait of a "send a template" or "follow up later" rule. */
export type RuleTemplateRow = {
    name: string;
    language: string;
    status: string;
    category: string | null;
    body_text: string | null;
    components: RawMetaComponent[] | null;
    parameter_format: string | null;
};

/** Approved templates this app can send, one per name and language. Null while loading. */
export function useRuleTemplates(): RuleTemplateRow[] | null {
    const [rows, setRows] = useState<RuleTemplateRow[] | null>(null);
    useEffect(() => {
        let gone = false;
        fetch("/api/integrations/whatsapp/templates", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((data: { templates?: RuleTemplateRow[] } | null) => {
                if (gone) return;
                const usable = (data?.templates ?? []).filter(
                    (t) => t.status === "APPROVED" && !(t.components?.length && sendBlockers({ components: t.components, category: t.category, parameterFormat: t.parameter_format }).length),
                );
                setRows([...new Map(usable.map((t) => [`${t.name}::${t.language}`, t])).values()]);
            })
            .catch(() => !gone && setRows([]));
        return () => {
            gone = true;
        };
    }, []);
    return rows;
}

/** A value as typed, and what to put when the lead has nothing for it. Kept as typed, spaces included. */
function split(param: string) {
    const { onEmpty } = parseParamWithEmpty(param);
    const at = param.lastIndexOf(EMPTY_DEFAULT_MARKER);
    return { value: at >= 0 ? param.slice(0, at) : param, fallback: onEmpty.mode === "default" ? onEmpty.value : "" };
}
const join = (value: string, fallback: string) => (fallback ? `${value}${EMPTY_DEFAULT_MARKER}${fallback}` : value);

export function TemplateFields({ trigger: t, templates, onChange }: { trigger: ReplyTrigger; templates: RuleTemplateRow[] | null; onChange: (p: Partial<ReplyTrigger>) => void }) {
    const followUp = t.action === "schedule_followup";
    const chosen = templates?.find((x) => x.name === t.templateName && (!t.templateLanguage || x.language === t.templateLanguage)) ?? null;
    const current = t.templateName ? `${t.templateName}::${t.templateLanguage || chosen?.language || "en"}` : "";
    const options = [
        { value: "", label: followUp ? "No template: the AI writes it" : templates?.length === 0 ? "No approved templates yet" : "Choose a template" },
        ...(templates ?? []).map((x) => ({ value: `${x.name}::${x.language}`, label: `${x.name} (${x.language})` })),
    ];
    if (current && !options.some((o) => o.value === current)) options.push({ value: current, label: `${t.templateName} (${templates ? "not approved" : "loading"})` });
    const slots = chosen ? rowSlots(chosen) : [];
    const params = slots.map((_, i) => t.templateParams?.[i] ?? "");
    const setParam = (i: number, next: string) => onChange({ templateParams: params.map((p, j) => (j === i ? next : p)) });
    const preview = chosen?.body_text ? templatePreview(chosen.body_text, slots, params.map((p) => split(p).value)) : "";

    return (
        <>
            <Field label="Approved template" className="md:col-span-2" hint={followUp ? "A template can be sent at any time, also days later." : "Sent exactly as Meta approved it."}>
                <Select
                    value={current}
                    options={options}
                    onChange={(e) => {
                        const [name, language] = e.target.value.split("::");
                        onChange(name ? { templateName: name, templateLanguage: language, templateParams: [] } : { templateName: undefined, templateLanguage: undefined, templateParams: undefined });
                    }}
                />
            </Field>
            {slots.map((slot, i) => {
                const { value, fallback } = split(params[i]);
                return (
                    <div key={slot.key} className="grid gap-3 sm:grid-cols-2 md:col-span-2">
                        <Field label={`${slot.label}${slot.optional ? " (optional)" : ""}`}>
                            <Input value={value} maxLength={500} placeholder={slot.kind === "body" && i === 0 ? "{{first_name}}" : "Words, or {{company}}"} onChange={(e) => setParam(i, join(e.target.value, fallback))} />
                        </Field>
                        {value.includes("{{") && (
                            <Field label="If the lead has none" hint="Left empty, nothing is sent and your team is told.">
                                <Input value={fallback} maxLength={500} onChange={(e) => setParam(i, join(value, e.target.value))} />
                            </Field>
                        )}
                    </div>
                );
            })}
            {preview && <p className="whitespace-pre-wrap break-words rounded-lg bg-emerald-500/10 px-3 py-2 text-[12.5px] text-fg-2 md:col-span-2">{preview}</p>}
        </>
    );
}

const UNITS = [
    { value: "1", label: "minutes" },
    { value: "60", label: "hours" },
    { value: "1440", label: "days" },
];

/** How long to wait before a follow-up, up to 30 days. */
export function FollowUpWait({ minutes, onChange }: { minutes: number; onChange: (minutes: number) => void }) {
    const fits = (u: number) => minutes > 0 && minutes % u === 0;
    const [unit, setUnit] = useState(() => (fits(1440) ? 1440 : fits(60) ? 60 : minutes ? 1 : 60));
    return (
        <Field label="Follow up after">
            <div className="flex flex-wrap gap-2">
                <NumberInput className="!w-[140px]" min={0} max={Math.floor((30 * 1440) / unit)} value={Math.round(minutes / unit)} onChange={(v) => onChange(v * unit)} aria-label="Follow up after" />
                <Select
                    aria-label="Unit"
                    className="!w-[120px]"
                    value={String(unit)}
                    options={UNITS}
                    onChange={(e) => {
                        const next = Number(e.target.value);
                        const count = Math.round(minutes / unit);
                        setUnit(next);
                        onChange(Math.min(count * next, 30 * 1440));
                    }}
                />
            </div>
        </Field>
    );
}
