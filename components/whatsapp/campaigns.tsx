"use client";

import { useCallback, useEffect, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { Eye, Info, Pause, Pencil, Play, Plus, RefreshCw, RotateCcw, Send, Trash2, TriangleAlert, Upload, UserPlus } from "lucide-react";
import { toast as sonnerToast } from "sonner";
import { CampaignEditor } from "@/components/whatsapp/campaign-editor";
import { templateTitle } from "@/components/whatsapp/flow-canvas";
import type { CampaignAi } from "@/lib/whatsapp/campaign-ai";
import { LEAD_TIME, type CampaignSchedule } from "@/lib/whatsapp/country-hours";
import { CampaignViewModal } from "@/components/whatsapp/campaign-view";
import { CampaignIcon } from "@/components/platform/campaign-icon";
import type { RawMetaComponent } from "@/lib/whatsapp/template-components";
import { confirmDialog } from "@/components/platform/dialogs";
import { campaignHours, dateState, extraFacts, firstSend, hoursText, stepWhen, zoneText } from "@/components/whatsapp/schedule-text";
import { momentText, type StepTiming } from "@/lib/whatsapp/timing";
import { NATURAL } from "@/lib/whatsapp/pacing";
import { ConsentFields } from "@/components/whatsapp/chat-extras";
import { versionB, type SendIf } from "@/lib/whatsapp/step-options";
import { Badge, Button, Callout, Card, EmptyState, Field, Modal, Page, PageHeader, Select, StatRow, fmtDate, toast } from "@/components/saas/ui";

/**
 * WhatsApp campaigns: a few approved templates sent in order, days apart, to leads with a WhatsApp
 * number, inside the hours you pick. A reply stops the sequence for that lead; STOP opts them out.
 */
const ACCENT = "#10B981";
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

type Step = { template: string; language: string; params: string[]; delay_days: number; delay_hours: number } & Omit<StepTiming, "delay_days" | "delay_hours">;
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
    /** its number's rating is medium (sending half) or low (waiting) */
    rating_hold?: "low" | "medium" | null;
    ai?: CampaignAi;
    schedule?: CampaignSchedule;
    steps: ({ step_order: number; delay_days: number; delay_hours: number; whatsapp_template: string; whatsapp_language: string; whatsapp_params: string[]; variants?: unknown; whatsapp_send_if?: string | null } & StepTiming)[];
    counts: Counts;
};
type Template = { name: string; language: string; status: string; body_text?: string | null; header_format?: string | null; components?: RawMetaComponent[] | null; connection_id?: string | null };
type Number = { id: string; display_phone_number: string | null; phone_number_id: string; status: string; is_default?: boolean };
type Draft = {
    id?: string;
    status?: string;
    name: string;
    timezone: string;
    send_days: string[];
    send_window_start: string;
    send_window_end: string;
    stop_on_reply: boolean;
    /** null: the workspace's default number */
    connection_id?: string | null;
    steps: Step[];
    ai?: CampaignAi;
    schedule?: CampaignSchedule;
    /** true when editing a paused campaign that already has enrolled leads (Item 6) */
    hasProgress?: boolean;
    pausedForEdit?: boolean;
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json?.error || `HTTP ${res.status}`), { code: json?.code as string | undefined, count: json?.count as number | undefined });
    return json as T;
}

const newStep = (first: boolean): Step => ({ template: "", language: "en", params: [], delay_days: first ? 0 : 2, delay_hours: 0 });
const blank = (): Draft => ({
    name: "",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
    send_days: ["mon", "tue", "wed", "thu", "fri"],
    send_window_start: "10:00",
    send_window_end: "19:00",
    stop_on_reply: true,
    // a wait that varies, so messages don't all go out in one burst
    schedule: { ...LEAD_TIME, pace: NATURAL },
    steps: [newStep(true)],
});
const STATUS_TONE: Record<string, any> = { draft: "slate", active: "green", paused: "amber", completed: "blue" };

export function WhatsAppCampaigns() {
    const [data, setData] = useState<{ configured: boolean; message?: string; campaigns: Campaign[] } | null>(null);
    const [templates, setTemplates] = useState<Template[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<Draft | null>(null);
    const [openUpload, setOpenUpload] = useState(false);
    const [viewing, setViewing] = useState<Campaign | null>(null);
    const [adding, setAdding] = useState<Campaign | null>(null);
    const [failedOf, setFailedOf] = useState<Campaign | null>(null);
    const [consent, setConsent] = useState<{ campaign: Campaign; count: number } | null>(null);
    const [followUpList, setFollowUpList] = useState<string | null>(null);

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
        const first = firstSend(c);
        const next = !first ? "Its last day has passed, so nothing will go out. Edit it to change that." : c.schedule?.lead_time && !c.schedule.start_date ? "Each lead gets it when it's time where they are." : first.getTime() > Date.now() + 60_000 ? `Messages go out from ${momentText(first, c.timezone)}${c.schedule?.lead_time ? ", each lead's local time" : ""}.` : "Messages are going out now.";
        const previous = c.status;
        try {
            await api(`/api/whatsapp/campaigns/${c.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
            const title = status === "active" ? (previous === "paused" ? "Campaign resumed" : "Campaign started") : "Campaign paused";
            if (previous === "active" || previous === "paused") {
                sonnerToast(title, {
                    description: status === "active" ? next : "No new messages will go out until you resume.",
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
                    description: status === "active" ? next : undefined,
                });
            }
            load();
        } catch (e: any) {
            if (e.code === "needs_opt_in") return setConsent({ campaign: c, count: e.count });
            toast("Couldn't change the campaign", { description: e.message, tone: "error" });
        }
    };
    const remove = async (c: Campaign) => {
        if (!(await confirmDialog({ title: `Delete "${c.name}"?`, description: "Your leads and the messages already sent stay.", confirmLabel: "Delete campaign", danger: true }))) return;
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
            steps: c.steps.map((s) => ({ template: s.whatsapp_template, language: s.whatsapp_language || "en", params: s.whatsapp_params || [], variant_b: versionB(s.variants), send_if: (s.whatsapp_send_if as SendIf | null) ?? "always", delay_days: s.delay_days, delay_hours: s.delay_hours, schedule_mode: s.schedule_mode ?? undefined, allowed_days: s.allowed_days, window_start: s.window_start?.slice(0, 5), window_end: s.window_end?.slice(0, 5), exact_send_at: s.exact_send_at })),
            ai: c.ai,
            schedule: c.schedule,
            status: c.status,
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

    if (editing)
        return (
            // not <Page>: its bottom padding would let the fitted editor scroll into empty space
            <div className="wa-editor-frame mx-auto w-full max-w-7xl sp-rise">
                <CampaignEditor draft={editing} templates={templates} openUpload={openUpload} initialList={followUpList} onClose={() => (setEditing(null), setOpenUpload(false), setFollowUpList(null), load())} onSaved={() => load()} />
            </div>
        );

    return (
        <Page>
            <PageHeader
                icon={FaWhatsapp}
                accent={ACCENT}
                eyebrow="WhatsApp · Campaigns"
                title="WhatsApp campaigns"
                description="Send your approved messages to leads, one after another, in the hours you choose. When someone replies, their follow-ups stop."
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
            {data?.configured === false && <Callout tone="amber" title="Not switched on yet">{data.message}</Callout>}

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
                                <div className="h-10 rounded bg-tint/[0.06]" />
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
                                <div className="flex min-w-0 items-start gap-3">
                                <CampaignIcon seed={c.id} />
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                        <p className="truncate text-[15px] font-semibold text-fg">{c.name}</p>
                                        <Badge tone={STATUS_TONE[c.status]} dot className="capitalize">
                                            {c.status}
                                        </Badge>
                                        {c.status !== "completed" && dateState(c) && <Badge tone={dateState(c)!.startsWith("Ended") ? "amber" : "blue"}>{dateState(c)}</Badge>}
                                    </div>
                                    <p className="mt-0.5 text-[12px] text-fg-3">
                                        {[`${c.steps.length} step${c.steps.length === 1 ? "" : "s"}`, hoursText(campaignHours(c)), c.schedule?.lead_time ? "each lead's local time" : zoneText(c.timezone), ...extraFacts(c), `created ${fmtDate(c.created_at)}`].join(" · ")}
                                    </p>
                                    <p className="mt-1 text-[12px] text-fg-3">{c.steps.map((s, i) => `${i ? ` → ${stepWhen(s, c.timezone).replace(/^[AO]/, (x) => x.toLowerCase())}: ` : ""}${templateTitle(s.whatsapp_template)}`).join("")}</p>
                                </div>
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
                            {c.rating_hold && (
                                <Callout tone="amber" title={c.rating_hold === "low" ? "Waiting for your number's rating to recover" : "Sending half as much for now"}>
                                    WhatsApp rates this number {c.rating_hold === "low" ? "low, so nothing goes out until it recovers" : "medium, so the campaign has slowed down"}. You can change this under WhatsApp settings, Sending rules.
                                </Callout>
                            )}
                            {c.problem && (
                                <Callout tone="amber" title="Paused by itself">
                                    {c.problem.last_error} Fix it, then press Resume.
                                </Callout>
                            )}
                            <StatRow
                                bare
                                className="mt-3 border-t border-tint/[0.08] pt-3"
                                items={[
                                    { label: "Leads", value: c.counts.total },
                                    { label: "Waiting", value: c.counts.pending + c.counts.queued + (c.counts.sent - c.counts.finished) },
                                    { label: "Finished", value: c.counts.finished },
                                    { label: "Replied", value: c.counts.replied },
                                    { label: "Asked to stop", value: c.counts.unsubscribed },
                                    Number(c.counts.failed) > 0
                                        ? { label: "Failed", value: <span className="text-danger">{c.counts.failed}</span>, hint: <span className="underline">See why</span>, onClick: () => setFailedOf(c) }
                                        : { label: "Failed", value: c.counts.failed },
                                ]}
                            />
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
                    onChanged={() => (setViewing(null), load())}
                    onFollowUp={(listId) => {
                        setViewing(null);
                        setFollowUpList(listId);
                        setEditing(blank());
                    }}
                />
            )}
            {consent && (
                <ConsentStart
                    campaign={consent.campaign}
                    count={consent.count}
                    onClose={() => setConsent(null)}
                    onDone={() => {
                        const c = consent.campaign;
                        setConsent(null);
                        void setStatus(c, "active");
                    }}
                />
            )}
            {failedOf && <FailedLeads campaign={failedOf} onClose={() => (setFailedOf(null), load())} />}
            {adding && <AddLeads campaign={adding} onUpload={() => (setOpenUpload(true), edit(adding), setAdding(null))} onClose={() => setAdding(null)} onDone={() => (setAdding(null), load())} />}
        </Page>
    );
}

function AddLeads({ campaign, onUpload, onClose, onDone }: { campaign: Campaign; onUpload: () => void; onClose: () => void; onDone: () => void }) {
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
            const out = await api<{ added: number; no_whatsapp_number: number; opted_out: number; already_in: number; no_opt_in?: number; already_replied?: number }>(`/api/whatsapp/campaigns/${campaign.id}/leads`, {
                method: "POST",
                body: JSON.stringify(source === "all" ? { all: true } : { list_id: source }),
            });
            const skipped = [
                out.no_whatsapp_number ? `${out.no_whatsapp_number} without a WhatsApp number` : "",
                out.opted_out ? `${out.opted_out} opted out` : "",
                out.no_opt_in ? `${out.no_opt_in} with no record that they agreed (pause the campaign to add them, then record it when you resume)` : "",
                out.already_in ? `${out.already_in} already in` : "",
            ].filter(Boolean);
            const warn = out.already_replied ? `${out.already_replied} of those added replied to you before: check you want to message them again.` : "";
            toast(`${out.added} lead${out.added === 1 ? "" : "s"} added`, { description: [skipped.length ? `Skipped: ${skipped.join(", ")}.` : "", warn].filter(Boolean).join(" ") || undefined });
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
            <Button className="mt-3" size="sm" variant="ghost" icon={Upload} onClick={onUpload}>
                Upload a file or paste a list instead
            </Button>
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
/** Before a start: people waiting with no record that they agreed. Record how they did, or leave them out. */
function ConsentStart({ campaign, count, onClose, onDone }: { campaign: Campaign; count: number; onClose: () => void; onDone: () => void }) {
    const [source, setSource] = useState("");
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState<"record" | "skip" | null>(null);
    const act = async (action: "record" | "skip") => {
        setBusy(action);
        try {
            await api(`/api/whatsapp/campaigns/${campaign.id}/consent`, { method: "POST", body: JSON.stringify(action === "record" ? { action, source, note: note.trim() || undefined } : { action }) });
            onDone();
        } catch (e: any) {
            toast("Couldn't do that", { description: e.message, tone: "error" });
            setBusy(null);
        }
    };
    const them = count === 1 ? "person has" : "people have";
    return (
        <Modal
            open
            onClose={onClose}
            width={520}
            title={`${count.toLocaleString()} ${them} no record of agreeing`}
            description="WhatsApp only lets you message first people who agreed to it. Messaging others gets numbers blocked and reported."
            footer={
                <div className="flex w-full flex-wrap justify-end gap-2">
                    <Button size="sm" variant="ghost" loading={busy === "skip"} disabled={!!busy} onClick={() => act("skip")}>
                        Leave them out and start
                    </Button>
                    <Button size="sm" variant="primary" loading={busy === "record"} disabled={!!busy || !source} onClick={() => act("record")}>
                        Save and start
                    </Button>
                </div>
            }
        >
            <ConsentFields source={source} note={note} onSource={setSource} onNote={setNote} />
        </Modal>
    );
}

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
    no_opt_in: "No record they agreed",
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
                                className="!w-[210px]"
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
