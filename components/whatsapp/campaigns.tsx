"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { Eye, Info, Pause, Pencil, Play, Plus, RefreshCw, RotateCcw, Send, Trash2, TriangleAlert, Upload, UserPlus, X } from "lucide-react";
import { toast as sonnerToast } from "sonner";
import { StepPreview, VariablePicker, type LeadFields } from "@/components/whatsapp/variable-picker";
import { CampaignViewModal } from "@/components/whatsapp/campaign-view";
import { WaPreview } from "@/components/whatsapp/wa-preview";
import { buildPreviewFromTemplate, parseTemplateComponents, type RawMetaComponent } from "@/lib/whatsapp/template-components";
import { Badge, Button, Callout, Card, EmptyState, Field, Input, Modal, Page, PageHeader, Select, ToggleRow, fmtDate, toast } from "@/components/saas/ui";

/**
 * WhatsApp campaigns: a few approved templates sent in order, days apart, to leads with a WhatsApp
 * number, inside the hours you pick. A reply stops the sequence for that lead; STOP opts them out.
 */
const ACCENT = "#10B981";
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

type Step = { template: string; language: string; params: string[]; delay_days: number; delay_hours: number };
type Counts = { total: number; finished: number; pending: number; queued: number; sent: number; replied: number; unsubscribed: number; failed: number };
type Campaign = {
    id: string;
    name: string;
    status: "draft" | "active" | "paused" | "completed";
    whatsapp_connection_id?: string | null;
    timezone: string;
    send_days: string[];
    send_window_start: string;
    send_window_end: string;
    stop_on_reply: boolean;
    created_at: string;
    problem: { last_error: string | null; failure_category: string } | null;
    steps: { step_order: number; delay_days: number; delay_hours: number; whatsapp_template: string; whatsapp_language: string; whatsapp_params: string[] }[];
    counts: Counts;
};
type Template = { name: string; language: string; status: string; body_text?: string | null; header_format?: string | null; components?: RawMetaComponent[] | null; connection_id?: string | null };
type Number = { id: string; display_phone_number: string | null; phone_number_id: string; status: string; is_default?: boolean };
type Draft = {
    id?: string;
    name: string;
    timezone: string;
    send_days: string[];
    send_window_start: string;
    send_window_end: string;
    stop_on_reply: boolean;
    /** null: the workspace's default number */
    connection_id?: string | null;
    steps: Step[];
    /** true when editing a paused campaign that already has enrolled leads (Item 6) */
    hasProgress?: boolean;
    pausedForEdit?: boolean;
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json as T;
}

const placeholderCount = (body?: string | null) => {
    const nums = [...String(body || "").matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
    return nums.length ? Math.max(...nums) : 0;
};
const DEFAULT_PARAMS = ["{{first_name}}", "{{company}}"];
const newStep = (first: boolean): Step => ({ template: "", language: "en", params: [], delay_days: first ? 0 : 2, delay_hours: 0 });
const blank = (): Draft => ({
    name: "",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
    send_days: ["mon", "tue", "wed", "thu", "fri"],
    send_window_start: "10:00",
    send_window_end: "19:00",
    stop_on_reply: true,
    steps: [newStep(true)],
});
const STATUS_TONE: Record<string, any> = { draft: "slate", active: "green", paused: "amber", completed: "blue" };

export function WhatsAppCampaigns() {
    const [data, setData] = useState<{ configured: boolean; message?: string; campaigns: Campaign[] } | null>(null);
    const [templates, setTemplates] = useState<Template[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<Draft | null>(null);
    const [viewing, setViewing] = useState<Campaign | null>(null);
    const [adding, setAdding] = useState<Campaign | null>(null);
    const [failedOf, setFailedOf] = useState<Campaign | null>(null);

    const load = useCallback(() => {
        api<{ configured: boolean; message?: string; campaigns: Campaign[] }>("/api/whatsapp/campaigns")
            .then((d) => {
                setData(d);
                setError(null);
            })
            .catch((e: Error) => setError(e.message));
    }, []);
    useEffect(() => {
        load();
        api<{ templates: Template[] }>("/api/integrations/whatsapp/templates")
            .then((d) => setTemplates(d.templates || []))
            .catch(() => setTemplates([]));
    }, [load]);

    const setStatus = async (c: Campaign, status: "active" | "paused") => {
        const previous = c.status;
        try {
            await api(`/api/whatsapp/campaigns/${c.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
            const title = status === "active" ? (previous === "paused" ? "Campaign resumed" : "Campaign started") : "Campaign paused";
            if (previous === "active" || previous === "paused") {
                sonnerToast(title, {
                    description: status === "active" ? "Messages go out within its sending hours." : "No new messages will go out until you resume.",
                    duration: 5000,
                    action: {
                        label: "Undo",
                        onClick: () => {
                            void api(`/api/whatsapp/campaigns/${c.id}`, { method: "PATCH", body: JSON.stringify({ status: previous }) })
                                .then(() => load())
                                .catch((err: any) => toast("Couldn't undo", { description: err.message, tone: "error" }));
                        },
                    },
                });
            } else {
                toast(title, {
                    description: status === "active" ? "Messages go out within its sending hours." : undefined,
                });
            }
            load();
        } catch (e: any) {
            toast("Couldn't change the campaign", { description: e.message, tone: "error" });
        }
    };
    const remove = async (c: Campaign) => {
        if (!confirm(`Delete "${c.name}"? Its leads stay in your lead list; the messages already sent stay in Conversations.`)) return;
        try {
            await api(`/api/whatsapp/campaigns/${c.id}`, { method: "DELETE" });
            load();
        } catch (e: any) {
            toast("Couldn't delete", { description: e.message, tone: "error" });
        }
    };
    const edit = (c: Campaign, pausedForEdit = false) =>
        setEditing({
            id: c.id,
            name: c.name,
            timezone: c.timezone,
            send_days: c.send_days,
            send_window_start: c.send_window_start,
            send_window_end: c.send_window_end,
            stop_on_reply: c.stop_on_reply,
            // only once 9_multiple_numbers.sql has added the column
            ...(c.whatsapp_connection_id !== undefined ? { connection_id: c.whatsapp_connection_id } : {}),
            steps: c.steps.map((s) => ({ template: s.whatsapp_template, language: s.whatsapp_language || "en", params: s.whatsapp_params || [], delay_days: s.delay_days, delay_hours: s.delay_hours })),
            hasProgress: c.counts.total > 0,
            pausedForEdit,
        });

    const pauseAndEdit = async (c: Campaign) => {
        try {
            await api(`/api/whatsapp/campaigns/${c.id}`, { method: "PATCH", body: JSON.stringify({ status: "paused" }) });
            toast("Campaign paused for editing", { description: "Save & resume when your changes are ready." });
            load();
            setViewing(null);
            edit({ ...c, status: "paused" }, true);
        } catch (e: any) {
            toast("Couldn't pause campaign", { description: e.message, tone: "error" });
        }
    };

    return (
        <Page>
            <PageHeader
                icon={FaWhatsapp}
                accent={ACCENT}
                eyebrow="WhatsApp · Campaigns"
                title="WhatsApp campaigns"
                description="Approved templates sent in order to leads with a WhatsApp number, inside the hours you choose. A reply stops the sequence for that lead."
                actions={
                    <>
                        <Button variant="ghost" icon={RefreshCw} onClick={load}>
                            Refresh
                        </Button>
                        <Button variant="secondary" icon={Upload} href="/dashboard/email?tab=leads">
                            <span title="Leads are shared by every channel. A CSV or sheet with only a phone column works for WhatsApp.">Import leads</span>
                        </Button>
                        <Button variant="primary" icon={Plus} disabled={data?.configured === false} onClick={() => setEditing(blank())}>
                            New campaign
                        </Button>
                    </>
                }
            />
            {error && <Callout tone="red" icon={TriangleAlert} title="Could not load">{error}</Callout>}
            {data?.configured === false && <Callout tone="amber" title="One database step left">{data.message}</Callout>}

            {data === null ? (
                <div className="space-y-3" aria-busy="true" aria-label="Loading campaigns">
                    {[0, 1].map((i) => (
                        <Card key={i}>
                            <div className="animate-pulse space-y-4">
                                <div className="flex items-start justify-between gap-4">
                                    <div className="space-y-2">
                                        <div className="h-4 w-44 rounded bg-tint/[0.08]" />
                                        <div className="h-3 w-64 rounded bg-tint/[0.06]" />
                                    </div>
                                    <div className="flex gap-2">
                                        <div className="h-8 w-20 rounded-lg bg-tint/[0.06]" />
                                        <div className="h-8 w-20 rounded-lg bg-tint/[0.08]" />
                                    </div>
                                </div>
                                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                                    {[0, 1, 2, 3, 4, 5].map((k) => (
                                        <div key={k} className="h-14 rounded-xl bg-tint/[0.06]" />
                                    ))}
                                </div>
                            </div>
                        </Card>
                    ))}
                </div>
            ) : data.campaigns.length === 0 ? (
                <Card>
                    <EmptyState icon={Send} title="No WhatsApp campaigns yet" description="Create one, add leads with a WhatsApp number, then start it." />
                </Card>
            ) : (
                <div className="space-y-3">
                    {data.campaigns.map((c) => (
                        <Card key={c.id}>
                            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                        <p className="truncate text-[15px] font-semibold text-fg">{c.name}</p>
                                        <Badge tone={STATUS_TONE[c.status]} dot>
                                            {c.status}
                                        </Badge>
                                    </div>
                                    <p className="mt-0.5 text-[12px] text-fg-3">
                                        {c.steps.length} step{c.steps.length === 1 ? "" : "s"} · {c.send_days.map((d) => d[0].toUpperCase() + d.slice(1)).join(", ")} · {c.send_window_start}–{c.send_window_end} {c.timezone} · created {fmtDate(c.created_at)}
                                    </p>
                                    <p className="mt-1 text-[12px] text-fg-3">{c.steps.map((s, i) => `${i ? ` → +${s.delay_days}d${s.delay_hours ? ` ${s.delay_hours}h` : ""} ` : ""}${s.whatsapp_template}`).join("")}</p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <Button size="sm" variant="ghost" icon={Eye} onClick={() => setViewing(c)}>
                                        View
                                    </Button>
                                    {c.status !== "completed" && (
                                        <Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setAdding(c)}>
                                            Add leads
                                        </Button>
                                    )}
                                    {(c.status === "draft" || c.status === "paused") && (
                                        <>
                                            <Button size="sm" variant="primary" icon={Play} onClick={() => setStatus(c, "active")}>
                                                {c.status === "draft" ? "Start" : "Resume"}
                                            </Button>
                                            <Button size="sm" variant="ghost" icon={Pencil} onClick={() => edit(c)}>
                                                Edit
                                            </Button>
                                        </>
                                    )}
                                    {c.status === "active" && (
                                        <>
                                            <Button size="sm" variant="ghost" icon={Pencil} onClick={() => pauseAndEdit(c)}>
                                                Pause and edit
                                            </Button>
                                            <Button size="sm" variant="secondary" icon={Pause} onClick={() => setStatus(c, "paused")}>
                                                Pause
                                            </Button>
                                        </>
                                    )}
                                    {c.status !== "active" && (
                                        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove(c)}>
                                            Delete
                                        </Button>
                                    )}
                                </div>
                            </div>
                            {c.problem && (
                                <Callout tone="amber" title="Paused by itself">
                                    {c.problem.last_error} Fix it, then press Resume.
                                </Callout>
                            )}
                            <div className="mt-3 grid grid-cols-3 gap-2 text-center md:grid-cols-6">
                                {[
                                    ["Leads", c.counts.total],
                                    ["Waiting", c.counts.pending + c.counts.queued + (c.counts.sent - c.counts.finished)],
                                    ["Finished", c.counts.finished],
                                    ["Replied", c.counts.replied],
                                    ["Opted out", c.counts.unsubscribed],
                                    ["Failed", c.counts.failed],
                                ].map(([label, n]) =>
                                    label === "Failed" && Number(n) > 0 ? (
                                        <button key={label} type="button" className="glass-inset rounded-xl px-2 py-2 text-danger" title="See why and retry" onClick={() => setFailedOf(c)}>
                                            <p className="text-[15px] font-semibold">{n}</p>
                                            <p className="text-[11px] underline">Failed · review</p>
                                        </button>
                                    ) : (
                                        <div key={label} className="glass-inset rounded-xl px-2 py-2">
                                            <p className="text-[15px] font-semibold text-fg">{n}</p>
                                            <p className="text-[11px] text-fg-3">{label}</p>
                                        </div>
                                    ),
                                )}
                            </div>
                        </Card>
                    ))}
                </div>
            )}

            {viewing && (
                <CampaignViewModal
                    campaign={viewing}
                    templates={templates}
                    onClose={() => setViewing(null)}
                    onPauseAndEdit={viewing.status === "active" ? () => pauseAndEdit(viewing) : undefined}
                />
            )}
            {editing && <CampaignForm draft={editing} templates={templates} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), load())} />}
            {failedOf && <FailedLeads campaign={failedOf} onClose={() => (setFailedOf(null), load())} />}
            {adding && <AddLeads campaign={adding} onClose={() => setAdding(null)} onDone={() => (setAdding(null), load())} />}
        </Page>
    );
}

function CampaignForm({ draft, templates, onClose, onSaved }: { draft: Draft; templates: Template[]; onClose: () => void; onSaved: () => void }) {
    const [d, setD] = useState<Draft>(draft);
    const [busy, setBusy] = useState(false);
    const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
    const setStep = (i: number, p: Partial<Step>) => set({ steps: d.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) });
    const [fields, setFields] = useState<LeadFields | null>(null);
    const [numbers, setNumbers] = useState<Number[]>([]);
    useEffect(() => {
        const q = d.id ? `?campaign_id=${encodeURIComponent(d.id)}` : "";
        api<LeadFields>(`/api/whatsapp/lead-fields${q}`).then(setFields).catch(() => setFields({ fields: [], custom: [] }));
        api<{ connections: Number[] }>("/api/integrations/whatsapp")
            .then((o) => setNumbers(o.connections.filter((c) => c.status === "active")))
            .catch(() => setNumbers([]));
    }, [d.id]);
    // templates live on a number's account, so a campaign only offers its number's templates
    const sendingId = d.connection_id || numbers.find((n) => n.is_default)?.id || numbers[0]?.id || null;
    const usable = useMemo(
        () => templates.filter((t) => t.status !== "REJECTED" && t.status !== "DISABLED" && (numbers.length < 2 || !t.connection_id || t.connection_id === sendingId)),
        [templates, numbers.length, sendingId],
    );

    const pickTemplate = (i: number, name: string) => {
        const t = templates.find((x) => x.name === name);
        const n = placeholderCount(t?.body_text);
        setStep(i, { template: name, language: t?.language || "en", params: Array.from({ length: n }, (_, k) => d.steps[i].params[k] ?? DEFAULT_PARAMS[k] ?? "") });
    };

    const save = async (andResume = false) => {
        if (!d.name.trim()) return toast("Give the campaign a name", { tone: "error" });
        if (d.steps.some((s) => !s.template)) return toast("Choose a template for every step", { tone: "error" });
        setBusy(true);
        try {
            const { id, hasProgress: _hp, pausedForEdit: _pfe, ...body } = d;
            await api(id ? `/api/whatsapp/campaigns/${id}` : "/api/whatsapp/campaigns", { method: id ? "PATCH" : "POST", body: JSON.stringify(body) });
            if (andResume && id) {
                await api(`/api/whatsapp/campaigns/${id}`, { method: "PATCH", body: JSON.stringify({ status: "active" }) });
                toast("Campaign saved and resumed", { description: "Updated steps apply to leads who haven't reached them yet." });
            } else {
                toast(id ? "Campaign saved" : "Campaign created", { description: id ? undefined : "Next, add leads and start it." });
            }
            onSaved();
        } catch (e: any) {
            toast("Couldn't save", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Modal
            open
            onClose={onClose}
            width={760}
            title={d.id ? "Edit WhatsApp campaign" : "New WhatsApp campaign"}
            description="Only approved templates can start a conversation on WhatsApp. Pending ones can be picked now; the campaign starts once they're approved."
            footer={
                <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="ghost" onClick={onClose}>
                        Cancel
                    </Button>
                    {d.id && (d.pausedForEdit || d.hasProgress) && (
                        <Button variant="secondary" icon={Play} loading={busy} onClick={() => save(true)}>
                            Save &amp; resume
                        </Button>
                    )}
                    <Button variant="primary" loading={busy} onClick={() => save(false)}>
                        {d.id ? "Save" : "Create"}
                    </Button>
                </div>
            }
        >
            <div className="space-y-4">
                {d.hasProgress && (
                    <Callout tone="amber" title="Leads are already enrolled">
                        Changes to a step (for example, editing step 2) apply to leads who haven&apos;t reached that step yet. Messages already sent stay unchanged.
                    </Callout>
                )}
                <Field label="Name" required>
                    <Input value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="December founders outreach" maxLength={120} />
                </Field>
                <div className="grid gap-3 md:grid-cols-3">
                    <Field label="From">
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
                {numbers.length > 1 && (
                    <Field label="Send from" hint="Templates are per number's WhatsApp account, so the list below shows this number's templates.">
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
                <ToggleRow title="Stop when they reply" description="A reply ends the sequence for that lead, so the conversation continues by hand or with AI replies." checked={d.stop_on_reply} onChange={(v) => set({ stop_on_reply: v })} />

                <div className="space-y-3">
                    {d.steps.map((s, i) => {
                        const t = templates.find((x) => x.name === s.template);
                        return (
                            <div key={i} className="glass-inset space-y-2 rounded-xl p-3">
                                <div className="flex items-center justify-between">
                                    <p className="text-[13px] font-semibold text-fg">Step {i + 1}</p>
                                    {d.steps.length > 1 && (
                                        <Button size="sm" variant="ghost" icon={X} onClick={() => set({ steps: d.steps.filter((_, j) => j !== i) })}>
                                            Remove
                                        </Button>
                                    )}
                                </div>
                                {i > 0 && (
                                    <div className="grid grid-cols-2 gap-2">
                                        <Field label="Days after the previous step">
                                            <Input type="number" min={0} max={60} value={s.delay_days} onChange={(e) => setStep(i, { delay_days: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })} />
                                        </Field>
                                        <Field label="Plus hours">
                                            <Input type="number" min={0} max={23} value={s.delay_hours} onChange={(e) => setStep(i, { delay_hours: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })} />
                                        </Field>
                                    </div>
                                )}
                                <Field label="Template">
                                    <Select
                                        value={s.template}
                                        onChange={(e) => pickTemplate(i, e.target.value)}
                                        options={[{ value: "", label: usable.length ? "Choose a template" : "No templates yet (see WhatsApp settings)" }, ...usable.map((x) => ({ value: x.name, label: `${x.name}${x.status === "APPROVED" ? "" : ` (${x.status.toLowerCase()})`}` }))]}
                                    />
                                </Field>
                                {t && (
                                    <div className="pt-1">
                                        <WaPreview
                                            {...buildPreviewFromTemplate(
                                                parseTemplateComponents(t.components, { body_text: t.body_text, header_format: t.header_format }),
                                                s.params,
                                            )}
                                            compact
                                        />
                                    </div>
                                )}
                                {s.params.length > 0 && (
                                    <div className="space-y-3 border-t pt-3" style={{ borderColor: "var(--line)" }}>
                                        <p className="text-[12.5px] font-semibold text-fg">What fills each variable</p>
                                        {s.params.map((p, k) => (
                                            <VariablePicker key={`${s.template}-${k}`} index={k} value={p} fields={fields} onChange={(v) => setStep(i, { params: s.params.map((x, j) => (j === k ? v : x)) })} />
                                        ))}
                                        <StepPreview
                                            template={s.template}
                                            language={s.language}
                                            params={s.params}
                                            body={t?.body_text}
                                            headerFormat={t?.header_format}
                                            components={t?.components}
                                            campaignId={d.id}
                                        />
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    {d.steps.length < 10 && (
                        <Button size="sm" variant="ghost" icon={Plus} onClick={() => set({ steps: [...d.steps, newStep(false)] })}>
                            Add a follow-up step
                        </Button>
                    )}
                </div>
            </div>
        </Modal>
    );
}

function AddLeads({ campaign, onClose, onDone }: { campaign: Campaign; onClose: () => void; onDone: () => void }) {
    const [lists, setLists] = useState<{ id: string; name: string; member_count?: number }[]>([]);
    const [source, setSource] = useState("all");
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        fetch("/api/email/lead-lists", { cache: "no-store" })
            .then((r) => r.json())
            .then((j) => setLists(Array.isArray(j?.lists) ? j.lists : []))
            .catch(() => setLists([]));
    }, []);
    const add = async () => {
        setBusy(true);
        try {
            const out = await api<{ added: number; no_whatsapp_number: number; opted_out: number; already_in: number }>(`/api/whatsapp/campaigns/${campaign.id}/leads`, {
                method: "POST",
                body: JSON.stringify(source === "all" ? { all: true } : { list_id: source }),
            });
            const skipped = [
                out.no_whatsapp_number ? `${out.no_whatsapp_number} without a WhatsApp number` : "",
                out.opted_out ? `${out.opted_out} opted out` : "",
                out.already_in ? `${out.already_in} already in` : "",
            ].filter(Boolean);
            toast(`${out.added} lead${out.added === 1 ? "" : "s"} added`, { description: skipped.length ? `Skipped: ${skipped.join(", ")}.` : undefined });
            onDone();
        } catch (e: any) {
            toast("Couldn't add leads", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };
    return (
        <Modal
            open
            onClose={onClose}
            title={`Add leads to ${campaign.name}`}
            description="Only leads with a WhatsApp number who haven't opted out are added. Up to 5,000 at a time."
            footer={
                <div className="flex justify-end gap-2">
                    <Button variant="ghost" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="primary" icon={UserPlus} loading={busy} onClick={add}>
                        Add leads
                    </Button>
                </div>
            }
        >
            <Field label="Which leads">
                <Select
                    value={source}
                    onChange={(e) => setSource(e.target.value)}
                    options={[{ value: "all", label: "Every lead with a WhatsApp number" }, ...lists.map((l) => ({ value: l.id, label: `List: ${l.name}${typeof l.member_count === "number" ? ` (${l.member_count})` : ""}` }))]}
                />
            </Field>
            {campaign.status === "active" && <p className="mt-3 text-[12px] text-fg-3">The campaign is running, so new leads get the first step at its next sending time.</p>}
        </Modal>
    );
}

type FailedItem = {
    id: string;
    name: string | null;
    company: string | null;
    phone: string | null;
    step: number;
    category: string;
    reason: string;
    guidance: string;
    suggested_retry_hours: number | null;
    can_retry: boolean;
    failed_at: string;
};
const CATEGORY_LABEL: Record<string, string> = {
    not_on_whatsapp: "Not on WhatsApp",
    marketing_opt_out: "Opted out",
    marketing_limit: "Held by Meta (too many business messages)",
    rate_limit: "Sending too fast",
    window_closed: "24-hour window closed",
    template: "Template problem",
    account: "Number or account problem",
    billing: "Meta billing",
    temporary: "WhatsApp briefly down",
    invalid: "Bad number or message",
    handoff: "Stopped by a person",
    unknown: "Other",
};
const WAITS = [
    { h: 1, label: "In 1 hour" },
    { h: 6, label: "In 6 hours" },
    { h: 24, label: "In 1 day" },
    { h: 72, label: "In 3 days" },
    { h: 168, label: "In 7 days" },
];

/** Why leads failed, what to do, and retrying the ones a retry can help, after a chosen wait. */
function FailedLeads({ campaign, onClose }: { campaign: Campaign; onClose: () => void }) {
    const [data, setData] = useState<{ items: FailedItem[]; by_category: Record<string, number> } | null>(null);
    const [kind, setKind] = useState<string>("");
    const [wait, setWait] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const load = useCallback(() => {
        api<{ items: FailedItem[]; by_category: Record<string, number> }>(`/api/whatsapp/campaigns/${campaign.id}/failed`)
            .then(setData)
            .catch((e: Error) => toast("Couldn't load failed leads", { description: e.message, tone: "error" }));
    }, [campaign.id]);
    useEffect(load, [load]);

    const kinds = Object.entries(data?.by_category ?? {}).sort((a, b) => b[1] - a[1]);
    const shown = (data?.items ?? []).filter((i) => !kind || i.category === kind);
    const sample = shown[0];
    const suggested = shown.find((i) => i.suggested_retry_hours !== null)?.suggested_retry_hours ?? 24;
    const hours = wait ?? suggested;
    const retryable = shown.filter((i) => i.can_retry);

    const retry = async () => {
        setBusy(true);
        try {
            const out = await api<{ retried: number; skipped: number }>(`/api/whatsapp/campaigns/${campaign.id}/failed`, {
                method: "POST",
                body: JSON.stringify(kind ? { category: kind, after_hours: hours } : { ids: retryable.map((i) => i.id), after_hours: hours }),
            });
            toast(`${out.retried} lead${out.retried === 1 ? "" : "s"} will be retried`, { description: out.skipped ? `${out.skipped} can't be retried.` : undefined });
            load();
        } catch (e: any) {
            toast("Couldn't retry", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Modal open onClose={onClose} width={760} title={`Failed leads · ${campaign.name}`} description="Hover a reason to see what it means. Leads not on WhatsApp, opted out or stopped by a person are never retried.">
            {data === null ? (
                <p className="py-6 text-center text-[12.5px] text-fg-3">Loading…</p>
            ) : !data.items.length ? (
                <EmptyState icon={Info} title="No failed leads" description="Everything that could be sent went out." />
            ) : (
                <div className="space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                        <Button size="sm" variant={!kind ? "primary" : "ghost"} onClick={() => (setKind(""), setWait(null))}>
                            All ({data.items.length})
                        </Button>
                        {kinds.map(([k, n]) => (
                            <Button key={k} size="sm" variant={kind === k ? "primary" : "ghost"} onClick={() => (setKind(k), setWait(null))}>
                                {CATEGORY_LABEL[k] ?? k} ({n})
                            </Button>
                        ))}
                    </div>
                    {kind && sample && (
                        <Callout tone={sample.can_retry ? "blue" : "amber"} title={sample.reason}>
                            {sample.guidance}
                        </Callout>
                    )}
                    <div className="max-h-[42vh] divide-y overflow-y-auto" style={{ borderColor: "var(--line)" }}>
                        {shown.map((i) => (
                            <div key={i.id} className="flex items-start justify-between gap-3 py-2">
                                <div className="min-w-0">
                                    <p className="truncate text-[13px] font-semibold text-fg">
                                        {i.name || i.phone || "Lead"}
                                        <span className="font-normal text-fg-3">
                                            {i.company ? ` · ${i.company}` : ""} · step {i.step}
                                        </span>
                                    </p>
                                    <p className="flex items-center gap-1 text-[12px] text-fg-3" title={i.guidance}>
                                        <Info size={12} className="shrink-0" /> {i.reason}
                                    </p>
                                </div>
                                <Badge tone={i.can_retry ? "amber" : "slate"}>{CATEGORY_LABEL[i.category] ?? i.category}</Badge>
                            </div>
                        ))}
                    </div>
                    {retryable.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: "var(--line)" }}>
                            <Select
                                className="w-[170px]"
                                value={String(hours)}
                                onChange={(e) => setWait(Number(e.target.value))}
                                options={WAITS.map((w) => ({ value: String(w.h), label: `${w.label}${w.h === suggested ? " (suggested)" : ""}` }))}
                            />
                            <Button size="sm" variant="primary" icon={RotateCcw} loading={busy} onClick={retry}>
                                Retry {retryable.length} lead{retryable.length === 1 ? "" : "s"}
                            </Button>
                            <span className="text-[11.5px] text-fg-3" title="Retrying sooner than Meta suggests usually fails the same way and can lower your number's quality.">
                                The suggested wait follows Meta's guidance for this failure.
                            </span>
                        </div>
                    )}
                </div>
            )}
        </Modal>
    );
}
