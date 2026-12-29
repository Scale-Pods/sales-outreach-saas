"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Database, Loader2, UploadCloud, UserPlus, Users } from "lucide-react";
import { Badge, Button, Card, Field, Input, Select, toast } from "@/components/saas/ui";
import { leadName, leadOutcome, type DataColumn } from "@/lib/whatsapp/campaign-data";
import type { UploadedLeads } from "@/components/whatsapp/lead-upload";
import { ACCENT, api, type EditorStep, type Sample } from "@/components/whatsapp/campaign-editor";

// the number rules and spreadsheet reader load only when someone uploads
const LeadUpload = dynamic(() => import("@/components/whatsapp/lead-upload").then((m) => m.LeadUpload), {
    ssr: false,
    loading: () => (
        <p className="flex items-center gap-2 py-6 text-[12.5px] text-fg-3">
            <Loader2 size={14} className="animate-spin" /> Getting ready…
        </p>
    ),
});
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

/** Who the campaign reaches, every column in their data (rename uploaded ones), and each lead's values. */
export function LeadsTab({
    audience,
    audienceOptions,
    onAudience,
    sample,
    cols,
    steps,
    labels,
    stepIdx,
    onStep,
    canAdd,
    adding,
    onAdd,
    onLabelsSaved,
    uploading,
    onUploading,
    onUploaded,
    timezone,
    saved,
    running,
}: {
    audience: string;
    audienceOptions: { value: string; label: string; hint?: string }[];
    onAudience: (v: string) => void;
    sample: Sample | null;
    cols: DataColumn[];
    steps: EditorStep[];
    /** what the chosen step's values are called */
    labels: string[];
    stepIdx: number;
    onStep: (i: number) => void;
    canAdd: boolean;
    adding: boolean;
    onAdd: () => void;
    onLabelsSaved: () => void;
    uploading: boolean;
    onUploading: (open: boolean) => void;
    onUploaded: (out: UploadedLeads) => void | Promise<void>;
    timezone: string;
    /** the campaign exists, so uploaded leads go straight into it */
    saved: boolean;
    running: boolean;
}) {
    const [filter, setFilter] = useState<"all" | "skip">("all");
    const [names, setNames] = useState<Record<string, string>>({});
    const [savingNames, setSavingNames] = useState(false);
    const step = steps[stepIdx];
    const leads = sample?.leads ?? [];
    const rows = useMemo(() => leads.map((l) => ({ lead: l, out: leadOutcome(step?.params ?? [], l) })), [leads, step]);
    const shown = filter === "skip" ? rows.filter((r) => !r.out.sends) : rows;
    const total = leads.length;
    const changedNames = Object.entries(names).filter(([k, v]) => v !== (sample?.labels?.[k] ?? ""));

    const saveNames = async () => {
        setSavingNames(true);
        try {
            await api("/api/whatsapp/lead-fields", { method: "PUT", body: JSON.stringify({ labels: Object.fromEntries(changedNames) }) });
            toast("Column names saved", { description: "They show in the variable picker from now on." });
            setNames({});
            onLabelsSaved();
        } catch (e: any) {
            toast("Couldn't save the names", { description: e.message, tone: "error" });
        } finally {
            setSavingNames(false);
        }
    };

    return (
        <div className="space-y-5">
            <div data-guide="wa-upload-leads">
            <Card panel title="Upload your data" description={uploading && !running ? undefined : running ? "The campaign is running, so new leads get the first message at the next sending time." : "An Excel or CSV file, cells pasted from a sheet, or a Google Sheet. Every column can be used in your messages."} icon={UploadCloud} accent={ACCENT}>
                {uploading ? (
                    <LeadUpload timezone={timezone} joins={saved} onDone={onUploaded} onCancel={() => onUploading(false)} />
                ) : (
                    <Button variant={sample?.leads.length ? "secondary" : "primary"} icon={UploadCloud} onClick={() => onUploading(true)}>
                        Upload leads
                    </Button>
                )}
            </Card>
            </div>

            <Card panel title="Who gets it" icon={Users} accent={ACCENT}>
                <div className="flex flex-col gap-3 md:flex-row md:items-end">
                    <div className="min-w-0 flex-1">
                        <Field label="Leads to look at" hint="The whole page (counts, preview, table) uses these leads.">
                            <Select value={audience} onChange={(e) => onAudience(e.target.value)} options={audienceOptions} />
                        </Field>
                    </div>
                    {canAdd && (
                        <Button variant="primary" icon={UserPlus} loading={adding} onClick={onAdd}>
                            Add these leads to the campaign
                        </Button>
                    )}
                </div>
                <p className="mt-2 text-[12px] text-fg-3">
                    {sample ? `${sample.total.toLocaleString()} lead${sample.total === 1 ? "" : "s"}${leads.length < sample.total ? `; this page checks the newest ${leads.length}` : ""}. ${audience === "upload" && !saved ? "They join the campaign when you create it." : "Only leads with a WhatsApp number who haven't opted out are added."}` : "Loading…"}
                </p>
            </Card>

            <Card panel title="Columns in your data" description="Every field and uploaded column these leads have. Rename uploaded columns so they're easy to pick." icon={Database} accent={ACCENT}>
                {cols.length === 0 ? (
                    <p className="text-[12.5px] text-fg-3">No leads yet.</p>
                ) : (
                    <div className="space-y-1.5">
                        {cols.map((c) => (
                            <div key={c.key} className="grid items-center gap-2 rounded-lg px-2 py-1.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_120px]" style={{ background: c.filled ? undefined : "transparent", opacity: c.filled ? 1 : 0.6 }}>
                                <div className="min-w-0">
                                    {c.kind === "column" ? (
                                        <Input
                                            value={names[c.key] ?? sample?.labels?.[c.key] ?? ""}
                                            placeholder={c.key}
                                            maxLength={40}
                                            onChange={(e) => setNames((n) => ({ ...n, [c.key]: e.target.value }))}
                                            aria-label={`Name for column ${c.key}`}
                                        />
                                    ) : (
                                        <p className="text-[13px] text-fg">{c.label}</p>
                                    )}
                                    {c.kind === "column" && <p className="mt-0.5 truncate font-mono text-[10.5px] text-fg-3">{c.key}</p>}
                                </div>
                                <p className="truncate text-[12px] text-fg-3">{c.sample ? `e.g. ${c.sample}` : "Empty for every lead"}</p>
                                <div>
                                    <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--line)" }}>
                                        <div className="h-full rounded-full" style={{ width: `${pct(c.filled, total)}%`, background: ACCENT }} />
                                    </div>
                                    <p className="mt-0.5 text-right text-[11px] tabular-nums text-fg-3">
                                        {c.filled}/{total}
                                    </p>
                                </div>
                            </div>
                        ))}
                        {changedNames.length > 0 && (
                            <div className="flex justify-end pt-2">
                                <Button size="sm" variant="primary" loading={savingNames} onClick={saveNames}>
                                    Save column names
                                </Button>
                            </div>
                        )}
                    </div>
                )}
            </Card>

            <Card panel title="What each lead gets" description="Each lead's value for every variable, and whether the step sends to them." icon={Users} accent={ACCENT}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                    {steps.length > 1 && (
                        <div className="w-[150px]">
                            <Select value={String(stepIdx)} onChange={(e) => onStep(Number(e.target.value))} options={steps.map((_, i) => ({ value: String(i), label: `Step ${i + 1}` }))} />
                        </div>
                    )}
                    <div className="w-[190px]">
                        <Select value={filter} onChange={(e) => setFilter(e.target.value as "all" | "skip")} options={[{ value: "all", label: `All leads (${rows.length})` }, { value: "skip", label: `Will skip (${rows.filter((r) => !r.out.sends).length})` }]} />
                    </div>
                </div>
                {!step?.template ? (
                    <p className="text-[12.5px] text-fg-3">Pick a template for this step on the Flow tab first.</p>
                ) : shown.length === 0 ? (
                    <p className="text-[12.5px] text-fg-3">{filter === "skip" ? "Nobody is skipped at this step." : "No leads yet."}</p>
                ) : (
                    <>
                        {/* phones: one card per lead */}
                        <div className="divide-y divide-tint/[0.08] md:hidden">
                            {shown.slice(0, 100).map(({ lead, out }) => (
                                <div key={lead.id} className="py-3">
                                    <div className="mb-1.5 flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="truncate text-[13px] font-medium text-fg">{leadName(lead)}</p>
                                            <p className="text-[11.5px] text-fg-3">{lead.phone_e164}</p>
                                        </div>
                                        <Outcome out={out} />
                                    </div>
                                    {out.cells.map((c, k) => (
                                        <p key={k} className="text-[12px]">
                                            <span className="font-mono text-fg-3">{labels[k] ?? `{{${k + 1}}}`}</span> <CellText c={c} />
                                        </p>
                                    ))}
                                </div>
                            ))}
                        </div>
                        {/* desktop: a table */}
                        <div className="hidden max-h-[60vh] overflow-auto md:block">
                            <table className="w-full text-left text-[12.5px]">
                                <thead className="sticky top-0 bg-surface">
                                    <tr className="text-[11.5px] text-fg-3">
                                        <th className="px-2 py-2 font-medium">Lead</th>
                                        {step.params.map((_, k) => (
                                            <th key={k} className="px-2 py-2 font-mono font-medium">{labels[k] ?? `{{${k + 1}}}`}</th>
                                        ))}
                                        <th className="px-2 py-2 font-medium">Result</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {shown.slice(0, 200).map(({ lead, out }) => (
                                        <tr key={lead.id} className="border-t" style={{ borderColor: "var(--line)" }}>
                                            <td className="max-w-[200px] px-2 py-2">
                                                <p className="truncate text-fg">{leadName(lead)}</p>
                                                <p className="truncate text-[11px] text-fg-3">{lead.phone_e164}</p>
                                            </td>
                                            {out.cells.map((c, k) => (
                                                <td key={k} className="max-w-[180px] truncate px-2 py-2">
                                                    <CellText c={c} />
                                                </td>
                                            ))}
                                            <td className="px-2 py-2">
                                                <Outcome out={out} />
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </>
                )}
            </Card>
        </div>
    );
}

function CellText({ c }: { c: { value: string; state: string } }) {
    if (c.state === "ai") return <span className="text-fg-3">AI writes it</span>;
    if (c.state === "missing") return <span className="text-warning">empty</span>;
    if (c.state === "unset") return <span className="text-fg-3">not set</span>;
    return (
        <span className={c.state === "default" ? "italic text-fg-2" : "text-fg"} title={c.state === "default" ? "Default text: this lead has no value" : undefined}>
            {c.value}
        </span>
    );
}

function Outcome({ out }: { out: { sends: boolean; reason: string | null } }) {
    return out.sends ? (
        <Badge tone="green">Sends</Badge>
    ) : (
        <span title={out.reason ?? undefined}>
            <Badge tone="amber">Skips</Badge>
        </span>
    );
}
