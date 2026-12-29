"use client";

import { useState } from "react";
import { Eye, TriangleAlert } from "lucide-react";
import { Button, Input, Select, Textarea, toast } from "@/components/saas/ui";
import { LEAD_FIELDS, aiParam, encodeParamWithEmpty, layoutHints, parseParamWithEmpty, type EmptyBehavior } from "@/lib/whatsapp/variables";
import { WaPreview } from "@/components/whatsapp/wa-preview";
import { buildPreviewFromTemplate, parseTemplateComponents, type RawMetaComponent } from "@/lib/whatsapp/template-components";
import { AiMark } from '@/components/platform/ai-mark';

/**
 * What fills one {{n}} in a campaign step: a lead field, a column from the lead upload, fixed text,
 * or a line the AI writes for each lead. Stored as one string (see lib/whatsapp/variables.ts).
 */
export type LeadFields = {
    fields: readonly { key: string; label: string; count?: number; sample?: string }[];
    custom: { key: string; label?: string; count: number; sample: string }[];
    leads_checked?: number;
    scope?: "campaign" | "workspace";
};
type Mode = "field" | "column" | "text" | "ai";

const builtIn = new Set<string>(LEAD_FIELDS.map((f) => f.key));
function modeOf(p: string): { mode: Mode; value: string; onEmpty: EmptyBehavior } {
    const { source: src, onEmpty } = parseParamWithEmpty(p);
    if (src.kind === "ai") return { mode: "ai", value: src.instruction, onEmpty };
    const one = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(src.template.trim());
    if (one) return builtIn.has(one[1]) ? { mode: "field", value: one[1], onEmpty } : { mode: "column", value: one[1], onEmpty };
    return { mode: "text", value: src.template, onEmpty };
}
const AI_EXAMPLES = ["One line on why our service fits their company, from their industry and notes", "A friendly reason we're reaching out, based on their job title", "A short line about the result similar companies got"];

export function VariablePicker({ index, value, onChange, fields }: { index: number; value: string; onChange: (v: string) => void; fields: LeadFields | null }) {
    const derived = modeOf(value);
    const [forced, setForced] = useState<Mode | null>(null);
    const mode = forced ?? derived.mode;
    const onEmpty = derived.onEmpty;
    const baseOf = (raw: string) => encodeParamWithEmpty(raw, onEmpty);
    const setEmpty = (next: EmptyBehavior) => {
        const base = mode === "ai" ? aiParam(derived.value) : mode === "field" || mode === "column" ? (derived.value ? `{{${derived.value}}}` : "") : derived.value;
        onChange(encodeParamWithEmpty(base, next));
    };
    const inner = forced === "text" && derived.mode !== "ai" ? derived.value : forced === "column" && derived.mode === "text" ? "" : derived.value;
    const setMode = (m: Mode) => {
        if (m === mode) return;
        setForced(m);
        const firstPresent = fields?.fields?.find((f) => (f.count ?? 0) > 0)?.key ?? "first_name";
        if (m === "field") onChange(baseOf(`{{${firstPresent}}}`));
        if (m === "column") onChange(fields?.custom[0] ? baseOf(`{{${fields.custom[0].key}}}`) : "");
        if (m === "text") onChange("");
        if (m === "ai") onChange(baseOf(aiParam("")));
    };
    const columns = fields?.custom ?? [];
    const builtInList = (fields?.fields?.length ? fields.fields : LEAD_FIELDS) as Array<{ key: string; label: string; count?: number; sample?: string }>;
    const hasCounts = builtInList.some((f) => typeof f.count === "number");
    const presentFields = hasCounts ? builtInList.filter((f) => (f.count ?? 0) > 0) : builtInList;
    const emptyFields = hasCounts ? builtInList.filter((f) => (f.count ?? 0) === 0) : [];
    const fieldOptions = [
        ...presentFields.map((f) => ({
            value: f.key,
            label: typeof f.count === "number" ? `${f.label} (${f.count} leads${f.sample ? `, e.g. ${f.sample}` : ""})` : f.label,
        })),
        ...emptyFields.map((f) => ({
            value: f.key,
            label: `${f.label} (Not in your data)`,
        })),
    ];
    return (
        <div className="space-y-2">
            <div className="grid gap-2 md:grid-cols-[170px_1fr]">
                <div>
                    <p className="mb-1 font-mono text-[12px] text-fg-3">{`{{${index + 1}}}`}</p>
                    <Select
                        value={mode}
                        onChange={(e) => setMode(e.target.value as Mode)}
                        options={[
                            { value: "field", label: "Lead field" },
                            { value: "column", label: "Column from upload" },
                            { value: "text", label: "Fixed text" },
                            { value: "ai", label: "AI writes it" },
                        ]}
                    />
                </div>
                <div className="min-w-0 self-end">
                    {mode === "field" && <Select value={inner} onChange={(e) => onChange(baseOf(`{{${e.target.value}}}`))} options={fieldOptions} />}
                    {mode === "column" &&
                        (columns.length ? (
                            <Select
                                value={inner}
                                onChange={(e) => onChange(baseOf(`{{${e.target.value}}}`))}
                                options={[
                                    ...(columns.some((c) => c.key === inner) || !inner ? [] : [{ value: inner, label: inner }]),
                                    ...columns.map((c) => ({ value: c.key, label: `${c.label || c.key} (${c.count} leads, e.g. ${c.sample})` })),
                                ]}
                            />
                        ) : (
                            <div>
                                <Input value={inner} placeholder="column name, e.g. pain_point" onChange={(e) => onChange(e.target.value.trim() ? baseOf(`{{${e.target.value.trim()}}}`) : "")} />
                                <p className="sp-hint">No upload columns found yet. Import leads with extra columns, then pick one here. Name it as in your file.</p>
                            </div>
                        ))}
                    {mode === "text" && (
                        <div>
                            <Input value={inner} maxLength={250} placeholder="Same for everyone, e.g. ScalePods. Fields work too: {{company}}" onChange={(e) => onChange(baseOf(e.target.value))} />
                        </div>
                    )}
                    {mode === "ai" && (
                        <div>
                            <Textarea rows={2} value={inner} maxLength={500} placeholder={AI_EXAMPLES[index % AI_EXAMPLES.length]} onChange={(e) => onChange(baseOf(aiParam(e.target.value)))} />
                            <p className="sp-hint flex items-center gap-1">
                                <AiMark size={12} /> Written for each lead from their data and your WhatsApp knowledge base. One line, up to 250 characters.
                            </p>
                        </div>
                    )}
                </div>
            </div>
            {(mode === "field" || mode === "column" || mode === "ai") && (
                <div className="grid gap-2 pl-0 md:grid-cols-[170px_1fr] md:pl-0">
                    <span className="self-center text-[11px] text-fg-3 md:text-right">If empty</span>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="w-[155px]">
                            <Select
                                value={onEmpty.mode === "skip" ? "skip" : onEmpty.mode === "default" ? "default" : "unset"}
                                onChange={(e) => {
                                    const next = e.target.value;
                                    if (next === "skip") setEmpty({ mode: "skip" });
                                    else if (next === "default") setEmpty({ mode: "default", value: onEmpty.mode === "default" ? onEmpty.value : "" });
                                    else setEmpty({ mode: "unset" });
                                }}
                                options={[
                                    { value: "unset", label: "Block / warn me" },
                                    { value: "default", label: "Use default text" },
                                    { value: "skip", label: "Skip this lead" },
                                ]}
                            />
                        </div>
                        {onEmpty.mode === "default" && (
                            <div className="min-w-[160px] flex-1">
                                <Input
                                    value={onEmpty.value}
                                    maxLength={120}
                                    placeholder="e.g. friend, your team"
                                    onChange={(e) => setEmpty({ mode: "default", value: e.target.value })}
                                />
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

type Preview = { lead_id: string; lead: string; text?: string; values?: string[]; error?: string };
type PreviewTplMeta = { header_format?: string | null; components?: RawMetaComponent[] | null };

/** "See it for real leads": the step's full WhatsApp message (header, body, footer, buttons) for up to 3 leads. */
export function StepPreview({
    template,
    language,
    params,
    body,
    headerFormat,
    components,
    campaignId,
}: {
    template: string;
    language: string;
    params: string[];
    body: string | null | undefined;
    headerFormat?: string | null;
    components?: RawMetaComponent[] | null;
    campaignId?: string;
}) {
    const [busy, setBusy] = useState(false);
    const [rows, setRows] = useState<Preview[] | null>(null);
    const [tplMeta, setTplMeta] = useState<PreviewTplMeta | null>(null);
    const [note, setNote] = useState("");
    const hints = body ? layoutHints(body, params) : [];
    const run = async () => {
        setBusy(true);
        try {
            const res = await fetch("/api/whatsapp/campaigns/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ template, language, params, campaign_id: campaignId }) });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
            setRows(j.previews || []);
            setTplMeta(j.template || null);
            setNote(j.note || "");
        } catch (e: any) {
            toast("Couldn't build the preview", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };
    const parsedTpl = parseTemplateComponents(tplMeta?.components ?? components, {
        body_text: body,
        header_format: tplMeta?.header_format ?? headerFormat,
    });
    return (
        <div className="space-y-2">
            {hints.map((h, i) => (
                <p key={i} className="flex items-start gap-1 text-[11.5px] text-warning">
                    <TriangleAlert size={12} className="mt-[2px] shrink-0" /> {h}
                </p>
            ))}
            <Button size="sm" variant="ghost" icon={Eye} loading={busy} disabled={!template} onClick={run}>
                {rows ? "Preview again" : "Preview with real leads"}
            </Button>
            {note && <p className="text-[12px] text-fg-3">{note}</p>}
            {rows && rows.length > 0 && (
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                    {rows.map((r) => (
                        <div key={r.lead_id} className="min-w-0 space-y-1.5">
                            <p className="truncate text-[11px] font-semibold text-fg-3">{r.lead}</p>
                            {r.text ? (
                                <WaPreview
                                    {...buildPreviewFromTemplate(
                                        parsedTpl,
                                        r.values ?? params,
                                    )}
                                    compact
                                />
                            ) : (
                                <p className="text-[12px] text-danger">{r.error}</p>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
