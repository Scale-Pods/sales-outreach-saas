"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Columns3, Database, Play, Plus, Save, Settings2, Sparkles, TriangleAlert, UserPlus, Users, X } from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Field, Input, Select, Tabs, Textarea, ToggleRow, cx, toast } from "@/components/saas/ui";
import { WaPreview } from "@/components/whatsapp/wa-preview";
import { StepPreview } from "@/components/whatsapp/variable-picker";
import { buildPreviewFromTemplate, parseTemplateComponents, type RawMetaComponent } from "@/lib/whatsapp/template-components";
import { OPTIONAL_BLANK, aiParam, encodeParamWithEmpty, parseParamWithEmpty, type EmptyBehavior, type LeadLike } from "@/lib/whatsapp/variables";
import { rowSlots, type Slot } from "@/lib/whatsapp/meta-template";
import { dataColumns, leadName, leadOutcome, stepCoverage, type DataColumn } from "@/lib/whatsapp/campaign-data";

/**
 * The WhatsApp campaign editor, laid out like the email campaign editor: a full page with the
 * sequence, the leads and their data, and the schedule. Everything is driven by the leads' real
 * data: each {{n}} can take any field or uploaded column, the page shows how many leads have it,
 * what each lead's message will say, and which leads would be skipped and why.
 */
const ACCENT = "#10B981";
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const MAX_STEPS = 10;

export type EditorStep = { template: string; language: string; params: string[]; delay_days: number; delay_hours: number };
export type EditorDraft = {
    id?: string;
    status?: string;
    name: string;
    timezone: string;
    send_days: string[];
    send_window_start: string;
    send_window_end: string;
    stop_on_reply: boolean;
    connection_id?: string | null;
    steps: EditorStep[];
    hasProgress?: boolean;
    pausedForEdit?: boolean;
};
export type EditorTemplate = { name: string; language: string; status: string; category?: string | null; body_text?: string | null; header_format?: string | null; components?: RawMetaComponent[] | null; parameter_format?: string | null; variable_bindings?: Record<string, string> | null; connection_id?: string | null };
type Number = { id: string; display_phone_number: string | null; phone_number_id: string; status: string; is_default?: boolean };
type SampleLead = LeadLike & { id: string; phone_e164?: string | null };
type Sample = { scope: "campaign" | "list" | "workspace"; total: number; leads: SampleLead[]; labels: Record<string, string> };
type Tab = "sequence" | "leads" | "schedule";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json as T;
}

const newStep = (first: boolean): EditorStep => ({ template: "", language: "en", params: [], delay_days: first ? 0 : 2, delay_hours: 0 });
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

/* ───────────── a variable's source, as the picker shows it ───────────── */

type Source = { kind: "column"; key: string } | { kind: "text"; text: string } | { kind: "ai"; instruction: string } | { kind: "none" };

function sourceOf(param: string): { source: Source; onEmpty: EmptyBehavior } {
    const { source, onEmpty } = parseParamWithEmpty(param);
    if (!param || !String(param).trim()) return { source: { kind: "none" }, onEmpty };
    if (source.kind === "ai") return { source: { kind: "ai", instruction: source.instruction }, onEmpty };
    const one = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(source.template.trim());
    if (one) return { source: { kind: "column", key: one[1] }, onEmpty };
    return { source: { kind: "text", text: source.template }, onEmpty };
}
function encode(source: Source, onEmpty: EmptyBehavior): string {
    if (source.kind === "none") return "";
    const base = source.kind === "ai" ? aiParam(source.instruction) : source.kind === "column" ? `{{${source.key}}}` : source.text;
    // fixed text never needs an empty rule
    return source.kind === "text" ? base : encodeParamWithEmpty(base, onEmpty);
}

/** A sensible first mapping: the column chosen in the template editor, else a likely one from the leads. */
function defaultParam(slot: Slot, index: number, cols: DataColumn[], bindings?: Record<string, string> | null): string {
    const bound = bindings?.[slot.key];
    if (bound) return encodeParamWithEmpty(`{{${bound}}}`, { mode: "skip" });
    if (slot.optional) return OPTIONAL_BLANK;
    // links, codes, places and dates are never guessed
    if (slot.kind !== "body") return "";
    const filled = cols.filter((c) => c.filled > 0);
    const prefer = index === 0 ? ["first_name", "full_name"] : index === 1 ? ["company"] : [];
    const pick = prefer.map((k) => filled.find((c) => c.key === k)).find(Boolean) ?? filled[index] ?? null;
    return pick ? encodeParamWithEmpty(`{{${pick.key}}}`, { mode: "skip" }) : "";
}

export function CampaignEditor({ draft, templates, onClose, onSaved }: { draft: EditorDraft; templates: EditorTemplate[]; onClose: () => void; onSaved: (id: string) => void }) {
    const [d, setD] = useState<EditorDraft>(draft);
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState<"" | "save" | "resume" | "add">("");
    const [tab, setTab] = useState<Tab>("sequence");
    const [stepIdx, setStepIdx] = useState(0);
    const [numbers, setNumbers] = useState<Number[]>([]);
    const [lists, setLists] = useState<{ id: string; name: string; member_count?: number }[]>([]);
    const [audience, setAudience] = useState<string>(draft.id && draft.hasProgress ? "campaign" : "all");
    const [sample, setSample] = useState<Sample | null>(null);
    const [sampleError, setSampleError] = useState<string | null>(null);

    const set = (p: Partial<EditorDraft>) => {
        setD((x) => ({ ...x, ...p }));
        setDirty(true);
    };
    const setStep = (i: number, p: Partial<EditorStep>) => set({ steps: d.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) });

    useEffect(() => {
        api<{ connections: Number[] }>("/api/integrations/whatsapp")
            .then((o) => setNumbers(o.connections.filter((c) => c.status === "active")))
            .catch(() => setNumbers([]));
        fetch("/api/email/lead-lists", { cache: "no-store" })
            .then((r) => r.json())
            .then((j) => setLists(Array.isArray(j?.lists) ? j.lists : []))
            .catch(() => setLists([]));
    }, []);

    const loadSample = useCallback(() => {
        const q = audience === "campaign" && d.id ? `?campaign_id=${encodeURIComponent(d.id)}` : audience !== "all" && audience !== "campaign" ? `?list_id=${encodeURIComponent(audience)}` : "";
        setSampleError(null);
        api<Sample>(`/api/whatsapp/campaigns/sample-leads${q}`)
            .then(setSample)
            .catch((e: Error) => setSampleError(e.message));
    }, [audience, d.id]);
    useEffect(() => loadSample(), [loadSample]);

    const leads = sample?.leads ?? [];
    const cols = useMemo(() => dataColumns(leads, sample?.labels ?? {}), [leads, sample?.labels]);
    const sendingId = d.connection_id || numbers.find((n) => n.is_default)?.id || numbers[0]?.id || null;
    // templates live on one number's account, so the campaign only offers its number's templates
    const usable = useMemo(
        () => templates.filter((t) => t.status !== "REJECTED" && t.status !== "DISABLED" && String(t.category || "").toUpperCase() !== "AUTHENTICATION" && (numbers.length < 2 || !t.connection_id || t.connection_id === sendingId)),
        [templates, numbers.length, sendingId],
    );
    const step = d.steps[Math.min(stepIdx, d.steps.length - 1)];
    // the same name can exist in several languages, so a step's template is its name and language
    const matches = (t: EditorTemplate, name?: string, language?: string) => t.name === name && (t.language || "en") === (language || "en");
    const tpl = usable.find((t) => matches(t, step?.template, step?.language)) ?? templates.find((t) => matches(t, step?.template, step?.language)) ?? null;
    const slots = useMemo(() => rowSlots(tpl), [tpl]);
    const coverage = useMemo(() => (step ? stepCoverage(step.params, leads) : null), [step, leads]);

    const pickTemplate = (i: number, key: string) => {
        const [name, language] = key.split("|");
        const t = usable.find((x) => matches(x, name, language));
        const slots = rowSlots(t);
        const prev = d.steps[i].params;
        // values carry over only where the old and new template ask for the same kind of thing
        const before = rowSlots(templates.find((x) => matches(x, d.steps[i].template, d.steps[i].language)));
        setStep(i, { template: name, language: language || "en", params: slots.map((s, k) => (before[k]?.kind === s.kind && prev[k] ? prev[k] : defaultParam(s, k, cols, t?.variable_bindings))) });
    };

    const problems = useMemo(() => {
        const out: string[] = [];
        if (!d.name.trim()) out.push("Give the campaign a name.");
        d.steps.forEach((s, i) => {
            if (!s.template) out.push(`Step ${i + 1}: choose a template.`);
            const slots = rowSlots(templates.find((t) => matches(t, s.template, s.language)));
            s.params.forEach((p, k) => {
                const what = slots[k]?.label ?? `{{${k + 1}}}`;
                if (!p || !String(p).trim()) out.push(`Step ${i + 1}: choose what fills ${what}.`);
                const { source, onEmpty } = parseParamWithEmpty(p);
                if (source.kind === "ai" && !source.instruction.trim()) out.push(`Step ${i + 1}: tell the AI what to write for ${what}.`);
                if (onEmpty.mode === "default" && !onEmpty.value.trim()) out.push(`Step ${i + 1}: type the default text for ${what}.`);
            });
        });
        if (!d.send_days.length) out.push("Pick at least one sending day.");
        if (d.send_window_start >= d.send_window_end) out.push("Sending hours must start before they end.");
        return out;
    }, [d, templates]);

    const save = async (andResume = false) => {
        if (problems.length) return toast("Fix this first", { description: problems[0], tone: "error" });
        setBusy(andResume ? "resume" : "save");
        try {
            const { id, status: _st, hasProgress: _hp, pausedForEdit: _pe, ...body } = d;
            const out = await api<{ campaign?: { id: string } }>(id ? `/api/whatsapp/campaigns/${id}` : "/api/whatsapp/campaigns", { method: id ? "PATCH" : "POST", body: JSON.stringify(body) });
            const savedId = id || out.campaign?.id || "";
            if (andResume && id) {
                await api(`/api/whatsapp/campaigns/${id}`, { method: "PATCH", body: JSON.stringify({ status: "active" }) });
                setD((x) => ({ ...x, status: "active" }));
                toast("Saved and resumed", { description: "Changed steps apply to leads who haven't reached them yet." });
            } else toast(id ? "Campaign saved" : "Campaign created", { description: id ? undefined : "Next: add the leads on the Leads tab, then start it." });
            if (!id && savedId) setD((x) => ({ ...x, id: savedId, status: "draft" }));
            setDirty(false);
            onSaved(savedId);
        } catch (e: any) {
            toast("Couldn't save", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };

    const addLeads = async () => {
        if (!d.id) return toast("Save the campaign first", { tone: "error" });
        setBusy("add");
        try {
            const out = await api<{ added: number; no_whatsapp_number: number; opted_out: number; already_in: number }>(`/api/whatsapp/campaigns/${d.id}/leads`, {
                method: "POST",
                body: JSON.stringify(audience === "all" ? { all: true } : { list_id: audience }),
            });
            const skipped = [out.no_whatsapp_number ? `${out.no_whatsapp_number} without a WhatsApp number` : "", out.opted_out ? `${out.opted_out} opted out` : "", out.already_in ? `${out.already_in} already in` : ""].filter(Boolean);
            toast(`${out.added} lead${out.added === 1 ? "" : "s"} added`, { description: skipped.length ? `Skipped: ${skipped.join(", ")}.` : undefined });
            setD((x) => ({ ...x, hasProgress: true }));
            setAudience("campaign");
            onSaved(d.id);
        } catch (e: any) {
            toast("Couldn't add leads", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };

    const statusTone = d.status === "active" ? "green" : d.status === "paused" ? "amber" : "slate";
    const audienceOptions = [
        ...(d.id && d.hasProgress ? [{ value: "campaign", label: "Leads in this campaign" }] : []),
        { value: "all", label: "Every lead with a WhatsApp number" },
        ...lists.map((l) => ({ value: l.id, label: `List: ${l.name}`, hint: typeof l.member_count === "number" ? `${l.member_count} leads` : undefined })),
    ];

    return (
        <div className="space-y-4">
            {/* header */}
            <div className="glass flex flex-col gap-3 rounded-2xl p-4 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => (!dirty || confirm("Leave without saving your changes?")) && onClose()} aria-label="Back to campaigns">
                        <span className="hidden sm:inline">Campaigns</span>
                    </Button>
                    <div className="min-w-0 flex-1">
                        <Input value={d.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="Campaign name, e.g. December founders outreach" aria-label="Campaign name" />
                    </div>
                    <Badge tone={statusTone} dot>
                        {d.status ? d.status[0].toUpperCase() + d.status.slice(1) : "New"}
                    </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {dirty && <span className="text-[12px] text-fg-3">Unsaved changes</span>}
                    {d.id && d.status === "paused" && (
                        <Button variant="secondary" icon={Play} loading={busy === "resume"} disabled={!!busy} onClick={() => save(true)}>
                            Save &amp; resume
                        </Button>
                    )}
                    <Button variant="primary" icon={Save} loading={busy === "save"} disabled={!!busy || d.status === "active"} title={d.status === "active" ? "Pause the campaign to change it" : undefined} onClick={() => save(false)}>
                        {d.id ? "Save" : "Create campaign"}
                    </Button>
                </div>
            </div>

            {d.status === "active" && (
                <Callout tone="amber" title="This campaign is running">
                    You can look around, but pause it from the campaign list to change it.
                </Callout>
            )}
            {d.hasProgress && d.status !== "active" && (
                <Callout tone="blue" title="Leads are already enrolled">
                    A changed step applies to leads who haven&apos;t reached it yet. Messages already sent stay as they were.
                </Callout>
            )}

            {/* summary */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Summary label="Steps" value={String(d.steps.length)} />
                <Summary label={sample?.scope === "campaign" ? "Leads in campaign" : "Leads you'd add"} value={sample ? sample.total.toLocaleString() : "…"} />
                <Summary label={`Step ${stepIdx + 1} sends to`} value={coverage ? `${coverage.sends}` : "…"} tone="green" />
                <Summary label={`Step ${stepIdx + 1} skips`} value={coverage ? `${coverage.skipped}` : "…"} tone={coverage?.skipped ? "amber" : undefined} />
            </div>

            <Tabs
                value={tab}
                onChange={(t) => setTab(t as Tab)}
                tabs={[
                    { value: "sequence", label: "Sequence", icon: Columns3 },
                    { value: "leads", label: "Leads & data", icon: Database },
                    { value: "schedule", label: "Schedule", icon: Settings2 },
                ]}
            />
            {sampleError && <Callout tone="red" title="Couldn't load your leads">{sampleError}</Callout>}

            {tab === "sequence" && (
                <div className="grid gap-4 lg:grid-cols-[190px_minmax(0,1fr)] 2xl:grid-cols-[190px_minmax(0,1fr)_360px]">
                    {/* step rail: a row on phones, a column on desktop */}
                    <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
                        {d.steps.map((s, i) => (
                            <button
                                key={i}
                                type="button"
                                onClick={() => setStepIdx(i)}
                                className={cx("min-w-[150px] shrink-0 rounded-xl border px-3 py-2.5 text-left lg:min-w-0", i === stepIdx ? "glass-inset" : "hover:bg-tint/5")}
                                style={{ borderColor: i === stepIdx ? ACCENT : "var(--line)" }}
                            >
                                <span className="block text-[12.5px] font-semibold text-fg">Step {i + 1}</span>
                                <span className="block truncate text-[11.5px] text-fg-3">{s.template || "No template yet"}</span>
                                <span className="block text-[11px] text-fg-3">{i === 0 ? "Sends first" : `${s.delay_days}d ${s.delay_hours ? `${s.delay_hours}h ` : ""}after step ${i}`}</span>
                            </button>
                        ))}
                        {d.steps.length < MAX_STEPS && (
                            <Button
                                size="sm"
                                variant="ghost"
                                icon={Plus}
                                className="shrink-0"
                                onClick={() => {
                                    set({ steps: [...d.steps, newStep(false)] });
                                    setStepIdx(d.steps.length);
                                }}
                            >
                                Add follow-up
                            </Button>
                        )}
                    </div>

                    {step && (
                        <Card>
                            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                                <p className="text-[15px] font-semibold text-fg">Step {stepIdx + 1}</p>
                                {d.steps.length > 1 && (
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        icon={X}
                                        onClick={() => {
                                            set({ steps: d.steps.filter((_, j) => j !== stepIdx) });
                                            setStepIdx(Math.max(0, stepIdx - 1));
                                        }}
                                    >
                                        Remove step
                                    </Button>
                                )}
                            </div>
                            <div className="space-y-4">
                                {stepIdx > 0 && (
                                    <div className="grid grid-cols-2 gap-3">
                                        <Field label="Days after the previous step">
                                            <Input type="number" min={0} max={60} value={step.delay_days} onChange={(e) => setStep(stepIdx, { delay_days: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })} />
                                        </Field>
                                        <Field label="Plus hours">
                                            <Input type="number" min={0} max={23} value={step.delay_hours} onChange={(e) => setStep(stepIdx, { delay_hours: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })} />
                                        </Field>
                                    </div>
                                )}
                                <Field label="Template" hint="Only approved templates can start a WhatsApp conversation. A template still in review can be picked; the step waits until Meta approves it.">
                                    <Select
                                        value={step.template ? `${step.template}|${step.language || "en"}` : ""}
                                        onChange={(e) => pickTemplate(stepIdx, e.target.value)}
                                        options={[
                                            { value: "", label: usable.length ? "Choose a template" : "No templates yet (WhatsApp settings → Templates)" },
                                            ...usable.map((x) => ({ value: `${x.name}|${x.language || "en"}`, label: usable.filter((y) => y.name === x.name).length > 1 ? `${x.name} (${x.language})` : x.name, hint: [x.status === "APPROVED" ? "Approved" : x.status.toLowerCase(), x.category?.toLowerCase(), rowSlots(x).length ? `${rowSlots(x).length} variable${rowSlots(x).length === 1 ? "" : "s"}` : "no variables"].filter(Boolean).join(" · ") })),
                                        ]}
                                    />
                                </Field>

                                {step.params.length > 0 && (
                                    <div className="space-y-3">
                                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                                            <p className="text-[13px] font-semibold text-fg">What fills each variable</p>
                                            <p className="text-[12px] text-fg-3">
                                                {sample ? `Counts from ${leads.length < (sample.total || 0) ? `${leads.length} of ${sample.total.toLocaleString()}` : leads.length} leads (${sample.scope === "campaign" ? "this campaign" : sample.scope === "list" ? "the chosen list" : "all with WhatsApp"})` : "Loading your leads…"}
                                            </p>
                                        </div>
                                        {step.params.map((p, k) => (
                                            <VariableRow
                                                key={`${step.template}-${k}`}
                                                slot={slots[k] ?? { key: `body:${k + 1}`, kind: "body", label: `{{${k + 1}}}` }}
                                                value={p}
                                                cols={cols}
                                                total={leads.length}
                                                coverage={coverage?.params[k] ?? null}
                                                onChange={(v) => setStep(stepIdx, { params: step.params.map((x, j) => (j === k ? v : x)) })}
                                            />
                                        ))}
                                        {step.params.some((p) => parseParamWithEmpty(p).source.kind === "ai") && (
                                            <div className="glass-inset rounded-xl p-3">
                                                <p className="mb-2 flex items-center gap-1.5 text-[12.5px] text-fg-2">
                                                    <Sparkles size={13} /> AI lines are written for each lead when the step sends. See them for 3 real leads:
                                                </p>
                                                <StepPreview template={step.template} language={step.language} params={step.params} body={tpl?.body_text} headerFormat={tpl?.header_format} components={tpl?.components} campaignId={d.id} />
                                            </div>
                                        )}
                                    </div>
                                )}
                                {tpl && step.params.length === 0 && <p className="text-[12.5px] text-fg-3">This template has no variables, so every lead gets the same message.</p>}
                            </div>
                        </Card>
                    )}

                    {step && (
                        <div className="lg:col-span-2 2xl:col-span-1">
                            <LeadPreview leads={leads} params={step.params} tpl={tpl} slots={slots} />
                        </div>
                    )}
                </div>
            )}

            {tab === "leads" && (
                <LeadsTab
                    audience={audience}
                    audienceOptions={audienceOptions}
                    onAudience={setAudience}
                    sample={sample}
                    cols={cols}
                    steps={d.steps}
                    labels={slots.map((s) => s.label)}
                    stepIdx={stepIdx}
                    onStep={setStepIdx}
                    canAdd={Boolean(d.id) && audience !== "campaign" && d.status !== "completed"}
                    adding={busy === "add"}
                    onAdd={addLeads}
                    onLabelsSaved={loadSample}
                />
            )}

            {tab === "schedule" && (
                <Card>
                    <div className="space-y-4">
                        {numbers.length > 1 && (
                            <Field label="Send from" hint="Templates belong to one number's WhatsApp account, so the Sequence tab shows this number's templates.">
                                <Select
                                    value={d.connection_id ?? ""}
                                    onChange={(e) => set({ connection_id: e.target.value || null })}
                                    options={[
                                        { value: "", label: `Default number (${numbers.find((n) => n.is_default)?.display_phone_number ?? "first live number"})` },
                                        ...numbers.map((n) => ({ value: n.id, label: n.display_phone_number || n.phone_number_id })),
                                    ]}
                                />
                            </Field>
                        )}
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Field label="Send from (time)">
                                <Input type="time" value={d.send_window_start} onChange={(e) => set({ send_window_start: e.target.value })} />
                            </Field>
                            <Field label="Until">
                                <Input type="time" value={d.send_window_end} onChange={(e) => set({ send_window_end: e.target.value })} />
                            </Field>
                            <Field label="Time zone">
                                <Input value={d.timezone} onChange={(e) => set({ timezone: e.target.value })} />
                            </Field>
                        </div>
                        <Field label="Days">
                            <div className="flex flex-wrap gap-1.5">
                                {DAYS.map((day) => {
                                    const on = d.send_days.includes(day);
                                    return (
                                        <Button key={day} size="sm" variant={on ? "primary" : "ghost"} onClick={() => set({ send_days: on ? d.send_days.filter((x) => x !== day) : [...d.send_days, day] })}>
                                            {day[0].toUpperCase() + day.slice(1)}
                                        </Button>
                                    );
                                })}
                            </div>
                        </Field>
                        <ToggleRow title="Stop when they reply" description="A reply ends the sequence for that lead, so the chat continues by hand or with AI replies." checked={d.stop_on_reply} onChange={(v) => set({ stop_on_reply: v })} />
                    </div>
                </Card>
            )}

            {problems.length > 0 && dirty && (
                <p className="flex items-start gap-1.5 text-[12px] text-warning">
                    <TriangleAlert size={13} className="mt-[1px] shrink-0" />
                    {problems.length} thing{problems.length === 1 ? "" : "s"} to fix before saving: {problems[0]}
                </p>
            )}
        </div>
    );
}

function Summary({ label, value, tone }: { label: string; value: string; tone?: "green" | "amber" }) {
    return (
        <div className="glass-inset rounded-xl px-3 py-2.5">
            <p className="text-[11.5px] text-fg-3">{label}</p>
            <p className="text-[18px] font-semibold tabular-nums" style={{ color: tone === "green" ? ACCENT : tone === "amber" ? "var(--warning, #f59e0b)" : undefined }}>
                {value}
            </p>
        </div>
    );
}

/** One value the template needs: where it comes from, what happens when a lead has none, and how many leads have it. */
function VariableRow({ slot, value, cols, total, coverage, onChange }: { slot: Slot; value: string; cols: DataColumn[]; total: number; coverage: { filled: number; usedDefault: number; missing: number; ai: boolean } | null; onChange: (v: string) => void }) {
    const blank = value === OPTIONAL_BLANK;
    const parsed = sourceOf(blank ? "" : value);
    const onEmpty = parsed.onEmpty;
    // "Fixed text" picked but nothing typed yet: keep showing the text box
    const [typing, setTyping] = useState(false);
    const source: Source = parsed.source.kind === "none" && typing ? { kind: "text", text: "" } : parsed.source;
    const pickValue = source.kind === "column" ? `col:${source.key}` : blank && !typing ? "blank" : source.kind;
    const known = source.kind !== "column" || cols.some((c) => c.key === source.key);
    const options = [
        ...cols.map((c) => ({ value: `col:${c.key}`, label: c.label, hint: c.filled ? `${c.filled}/${total} leads${c.sample ? ` · e.g. ${c.sample}` : ""}` : "Not in your data" })),
        ...(known ? [] : [{ value: pickValue, label: (source as { key: string }).key, hint: "Not in these leads" }]),
        { value: "text", label: "Fixed text", hint: "the same words for everyone" },
        // the AI writes message text; it never makes up links, codes, places or dates
        ...(slot.kind === "body" ? [{ value: "ai", label: "AI writes it", hint: "a line written for each lead" }] : []),
        ...(slot.optional ? [{ value: "blank", label: "Leave empty" }] : []),
        ...(source.kind === "none" && pickValue === "none" ? [{ value: "none", label: "Choose…" }] : []),
    ];
    const onPick = (v: string) => {
        const empty: EmptyBehavior = onEmpty.mode === "unset" ? { mode: "skip" } : onEmpty;
        setTyping(v === "text");
        if (v.startsWith("col:")) onChange(encode({ kind: "column", key: v.slice(4) }, empty));
        else if (v === "text") onChange("");
        else if (v === "ai") onChange(encode({ kind: "ai", instruction: "" }, empty));
        else if (v === "blank") onChange(OPTIONAL_BLANK);
    };
    const setEmpty = (e: EmptyBehavior) => onChange(encode(source, e));
    const filledPct = coverage && total ? pct(coverage.filled, total) : 0;
    return (
        <div className="glass-inset space-y-2.5 rounded-xl p-3">
            <div className="space-y-1.5">
                <p className="break-words text-[13px] font-semibold text-fg">
                    <span className={slot.kind === "body" ? "font-mono" : undefined}>{slot.label}</span>
                    {slot.optional && <span className="font-normal text-fg-3"> · optional</span>}
                </p>
                <Select value={pickValue} onChange={(e) => onPick(e.target.value)} options={options} aria-label={`What fills ${slot.label}`} />
            </div>
            {source.kind === "text" && (
                <div>
                    <Input value={source.text} maxLength={250} placeholder={slot.sample ? `e.g. ${slot.sample}` : slot.kind === "expiry" ? "e.g. 2027-01-31T18:00+05:30" : "e.g. ScalePods. Fields work too: {{company}}"} onChange={(e) => onChange(e.target.value)} autoFocus={typing && !source.text} />
                </div>
            )}
            {source.kind === "ai" && (
                <div>
                    <Textarea rows={2} value={source.instruction} maxLength={500} placeholder="e.g. One line on why we fit their company, from their industry" onChange={(e) => onChange(encode({ kind: "ai", instruction: e.target.value }, onEmpty))} />
                </div>
            )}
            {(source.kind === "column" || source.kind === "ai") && (
                <div className="grid gap-2 sm:grid-cols-[64px_minmax(0,1fr)] sm:items-center">
                    <span className="text-[11.5px] text-fg-3">If empty</span>
                    <div className="flex flex-wrap gap-2">
                        <div className="w-full sm:w-[190px]">
                            <Select
                                value={onEmpty.mode}
                                onChange={(e) => {
                                    const m = e.target.value;
                                    setEmpty(m === "default" ? { mode: "default", value: onEmpty.mode === "default" ? onEmpty.value : "" } : m === "skip" ? { mode: "skip" } : { mode: "unset" });
                                }}
                                options={[
                                    { value: "skip", label: "Skip that lead" },
                                    { value: "default", label: "Use default text" },
                                    { value: "unset", label: "Stop me before starting" },
                                ]}
                            />
                        </div>
                        {onEmpty.mode === "default" && (
                            <div className="min-w-0 flex-1">
                                <Input value={onEmpty.value} maxLength={120} placeholder="e.g. there, your team" onChange={(e) => setEmpty({ mode: "default", value: e.target.value })} aria-label="Default text" />
                            </div>
                        )}
                    </div>
                </div>
            )}
            {source.kind === "column" && coverage && total > 0 && (
                <div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--line)" }}>
                        <div className="h-full rounded-full" style={{ width: `${filledPct}%`, background: filledPct === 100 ? ACCENT : "#f59e0b" }} />
                    </div>
                    <p className="mt-1 text-[11.5px] text-fg-3">
                        {coverage.filled} of {total} leads have it
                        {coverage.usedDefault ? ` · ${coverage.usedDefault} get the default` : ""}
                        {coverage.missing ? ` · ${coverage.missing} ${onEmpty.mode === "skip" ? "will be skipped" : onEmpty.mode === "unset" ? "have nothing (Start will stop you)" : "have nothing"}` : ""}
                    </p>
                </div>
            )}
        </div>
    );
}

/** The message as one lead will get it, stepping through the real leads. */
function LeadPreview({ leads, params, tpl, slots }: { leads: SampleLead[]; params: string[]; tpl: EditorTemplate | null; slots: Slot[] }) {
    const [i, setI] = useState(0);
    const [onlySkipped, setOnlySkipped] = useState(false);
    const list = useMemo(() => (onlySkipped ? leads.filter((l) => !leadOutcome(params, l).sends) : leads), [leads, params, onlySkipped]);
    const idx = Math.min(i, Math.max(0, list.length - 1));
    const lead = list[idx];
    const outcome = lead ? leadOutcome(params, lead) : null;
    const name = (k: number) => slots[k]?.label ?? `{{${k + 1}}}`;
    const values = outcome ? outcome.cells.map((c, k) => (c.state === "ai" ? `✦ AI line for ${name(k)}` : c.value || name(k))) : params.map((_, k) => name(k));
    const parsed = tpl ? parseTemplateComponents(tpl.components, { body_text: tpl.body_text, header_format: tpl.header_format }) : null;
    return (
        <Card className="2xl:sticky 2xl:top-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[13px] font-semibold text-fg">Preview for a real lead</p>
                <label className="flex items-center gap-1.5 text-[12px] text-fg-3">
                    <input type="checkbox" checked={onlySkipped} onChange={(e) => (setOnlySkipped(e.target.checked), setI(0))} /> Only leads that skip
                </label>
            </div>
            {!tpl ? (
                <EmptyState icon={Columns3} title="Pick a template" description="The message shows here as each lead will get it." />
            ) : !lead ? (
                <p className="text-[12.5px] text-fg-3">{onlySkipped ? "No lead is skipped at this step." : "No leads to preview yet. Add leads with a WhatsApp number, or pick a list on the Leads & data tab."}</p>
            ) : (
                <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                        <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={idx === 0} onClick={() => setI(idx - 1)} aria-label="Previous lead" />
                        <div className="min-w-0 text-center">
                            <p className="truncate text-[13px] font-medium text-fg">{leadName(lead)}</p>
                            <p className="text-[11.5px] text-fg-3">
                                Lead {idx + 1} of {list.length}
                                {lead.phone_e164 ? ` · ${lead.phone_e164}` : ""}
                            </p>
                        </div>
                        <Button size="sm" variant="ghost" icon={ChevronRight} disabled={idx >= list.length - 1} onClick={() => setI(idx + 1)} aria-label="Next lead" />
                    </div>
                    {outcome?.sends ? (
                        <Badge tone="green" dot>
                            Sends{outcome.cells.some((c) => c.state === "default") ? " (uses a default)" : ""}
                        </Badge>
                    ) : (
                        <Badge tone="amber" dot>
                            Skipped: {outcome?.reason}
                        </Badge>
                    )}
                    {parsed && <WaPreview {...buildPreviewFromTemplate(parsed, values)} />}
                </div>
            )}
        </Card>
    );
}

/** Who the campaign reaches, every column in their data (rename uploaded ones), and each lead's values. */
function LeadsTab({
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
        <div className="space-y-4">
            <Card title="Who gets it" icon={Users} accent={ACCENT}>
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
                    {sample ? `${sample.total.toLocaleString()} lead${sample.total === 1 ? "" : "s"}${leads.length < sample.total ? `; this page checks the newest ${leads.length}` : ""}. Only leads with a WhatsApp number who haven't opted out are added.` : "Loading…"}
                </p>
            </Card>

            <Card title="Columns in your data" description="Every field and uploaded column these leads have. Rename uploaded columns so they're easy to pick." icon={Database} accent={ACCENT}>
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

            <Card title="What each lead gets" description="Each lead's value for every variable, and whether the step sends to them." icon={Users} accent={ACCENT}>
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
                    <p className="text-[12.5px] text-fg-3">Pick a template for this step on the Sequence tab first.</p>
                ) : shown.length === 0 ? (
                    <p className="text-[12.5px] text-fg-3">{filter === "skip" ? "Nobody is skipped at this step." : "No leads yet."}</p>
                ) : (
                    <>
                        {/* phones: one card per lead */}
                        <div className="space-y-2 md:hidden">
                            {shown.slice(0, 100).map(({ lead, out }) => (
                                <div key={lead.id} className="glass-inset rounded-xl p-3">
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
                                <thead className="sticky top-0" style={{ background: "var(--surface-1, var(--bg))" }}>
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
