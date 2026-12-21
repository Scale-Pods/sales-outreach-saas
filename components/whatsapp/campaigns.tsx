"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { Pause, Pencil, Play, Plus, RefreshCw, Send, Trash2, TriangleAlert, UserPlus, X } from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Field, Input, Modal, Page, PageHeader, Select, ToggleRow, fmtDate, toast } from "@/components/saas/ui";

/**
 * WhatsApp campaigns: a few approved templates sent in order, days apart, to leads with a WhatsApp
 * number, inside the hours you pick. A reply stops the sequence for that lead; STOP opts them out.
 */
const ACCENT = "#10B981";
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const MERGE = [
    { tag: "{{first_name}}", label: "First name" },
    { tag: "{{last_name}}", label: "Last name" },
    { tag: "{{full_name}}", label: "Full name" },
    { tag: "{{company}}", label: "Company" },
    { tag: "{{job_title}}", label: "Job title" },
];

type Step = { template: string; language: string; params: string[]; delay_days: number; delay_hours: number };
type Counts = { total: number; finished: number; pending: number; queued: number; sent: number; replied: number; unsubscribed: number; failed: number };
type Campaign = {
    id: string;
    name: string;
    status: "draft" | "active" | "paused" | "completed";
    timezone: string;
    send_days: string[];
    send_window_start: string;
    send_window_end: string;
    stop_on_reply: boolean;
    created_at: string;
    steps: { step_order: number; delay_days: number; delay_hours: number; whatsapp_template: string; whatsapp_language: string; whatsapp_params: string[] }[];
    counts: Counts;
};
type Template = { name: string; language: string; status: string; body_text?: string | null };
type Draft = { id?: string; name: string; timezone: string; send_days: string[]; send_window_start: string; send_window_end: string; stop_on_reply: boolean; steps: Step[] };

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
    const [adding, setAdding] = useState<Campaign | null>(null);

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
        try {
            await api(`/api/whatsapp/campaigns/${c.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
            toast(status === "active" ? (c.status === "paused" ? "Campaign resumed" : "Campaign started") : "Campaign paused", {
                description: status === "active" ? "Messages go out within its sending hours." : undefined,
            });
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
    const edit = (c: Campaign) =>
        setEditing({
            id: c.id,
            name: c.name,
            timezone: c.timezone,
            send_days: c.send_days,
            send_window_start: c.send_window_start,
            send_window_end: c.send_window_end,
            stop_on_reply: c.stop_on_reply,
            steps: c.steps.map((s) => ({ template: s.whatsapp_template, language: s.whatsapp_language || "en", params: s.whatsapp_params || [], delay_days: s.delay_days, delay_hours: s.delay_hours })),
        });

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
                        <Button variant="primary" icon={Plus} disabled={data?.configured === false} onClick={() => setEditing(blank())}>
                            New campaign
                        </Button>
                    </>
                }
            />
            {error && <Callout tone="red" icon={TriangleAlert} title="Could not load">{error}</Callout>}
            {data?.configured === false && <Callout tone="amber" title="One database step left">{data.message}</Callout>}

            {data === null ? (
                <Card>
                    <p className="py-8 text-center text-[12.5px] text-fg-3">Loading…</p>
                </Card>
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
                                        <Button size="sm" variant="secondary" icon={Pause} onClick={() => setStatus(c, "paused")}>
                                            Pause
                                        </Button>
                                    )}
                                    {c.status !== "active" && (
                                        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove(c)}>
                                            Delete
                                        </Button>
                                    )}
                                </div>
                            </div>
                            <div className="mt-3 grid grid-cols-3 gap-2 text-center md:grid-cols-6">
                                {[
                                    ["Leads", c.counts.total],
                                    ["Waiting", c.counts.pending + c.counts.queued + (c.counts.sent - c.counts.finished)],
                                    ["Finished", c.counts.finished],
                                    ["Replied", c.counts.replied],
                                    ["Opted out", c.counts.unsubscribed],
                                    ["Failed", c.counts.failed],
                                ].map(([label, n]) => (
                                    <div key={label} className="glass-inset rounded-xl px-2 py-2">
                                        <p className="text-[15px] font-semibold text-fg">{n}</p>
                                        <p className="text-[11px] text-fg-3">{label}</p>
                                    </div>
                                ))}
                            </div>
                        </Card>
                    ))}
                </div>
            )}

            {editing && <CampaignForm draft={editing} templates={templates} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), load())} />}
            {adding && <AddLeads campaign={adding} onClose={() => setAdding(null)} onDone={() => (setAdding(null), load())} />}
        </Page>
    );
}

function CampaignForm({ draft, templates, onClose, onSaved }: { draft: Draft; templates: Template[]; onClose: () => void; onSaved: () => void }) {
    const [d, setD] = useState<Draft>(draft);
    const [busy, setBusy] = useState(false);
    const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
    const setStep = (i: number, p: Partial<Step>) => set({ steps: d.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) });
    const usable = useMemo(() => templates.filter((t) => t.status !== "REJECTED" && t.status !== "DISABLED"), [templates]);

    const pickTemplate = (i: number, name: string) => {
        const t = templates.find((x) => x.name === name);
        const n = placeholderCount(t?.body_text);
        setStep(i, { template: name, language: t?.language || "en", params: Array.from({ length: n }, (_, k) => d.steps[i].params[k] ?? DEFAULT_PARAMS[k] ?? "") });
    };

    const save = async () => {
        if (!d.name.trim()) return toast("Give the campaign a name", { tone: "error" });
        if (d.steps.some((s) => !s.template)) return toast("Choose a template for every step", { tone: "error" });
        setBusy(true);
        try {
            const { id, ...body } = d;
            await api(id ? `/api/whatsapp/campaigns/${id}` : "/api/whatsapp/campaigns", { method: id ? "PATCH" : "POST", body: JSON.stringify(body) });
            toast(id ? "Campaign saved" : "Campaign created", { description: id ? undefined : "Next, add leads and start it." });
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
            width={720}
            title={d.id ? "Edit WhatsApp campaign" : "New WhatsApp campaign"}
            description="Only approved templates can start a conversation on WhatsApp. Pending ones can be picked now; the campaign starts once they're approved."
            footer={
                <div className="flex justify-end gap-2">
                    <Button variant="ghost" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="primary" loading={busy} onClick={save}>
                        {d.id ? "Save" : "Create"}
                    </Button>
                </div>
            }
        >
            <div className="space-y-4">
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
                                {t?.body_text && <p className="whitespace-pre-wrap text-[12px] text-fg-3">{t.body_text}</p>}
                                {s.params.map((p, k) => (
                                    <Field key={k} label={`Value for {{${k + 1}}}`} hint={`Merge tags: ${MERGE.map((m) => m.tag).join(" ")}`}>
                                        <Input value={p} onChange={(e) => setStep(i, { params: s.params.map((v, j) => (j === k ? e.target.value : v)) })} />
                                    </Field>
                                ))}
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
