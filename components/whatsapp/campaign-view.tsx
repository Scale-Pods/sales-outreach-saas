"use client";

import type { CampaignSchedule } from "@/lib/whatsapp/country-hours";
import type { StepTiming } from "@/lib/whatsapp/timing";
import { campaignHours, extraFacts, hoursText, stepWhen, zoneText } from "@/components/whatsapp/schedule-text";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Clock, ExternalLink, Info, Layers, MessageSquare, Users } from "lucide-react";
import { Badge, Button, Callout, EmptyState, Modal, Select, cx, fmtDate } from "@/components/saas/ui";
import { WaPreview } from "@/components/whatsapp/wa-preview";
import { buildPreviewFromTemplate, parseTemplateComponents, type RawMetaComponent } from "@/lib/whatsapp/template-components";
import type { DeliveryFunnel, VersionResult } from "@/lib/whatsapp/funnel";
import { SEND_IF, isSendIf, versionB } from "@/lib/whatsapp/step-options";
import { SEGMENTS, type Segment } from "@/lib/whatsapp/segments";
import { toast } from "@/components/saas/ui";
import { parseParam, OPTIONAL_BLANK } from "@/lib/whatsapp/variables";
import { rowSlots } from "@/lib/whatsapp/meta-template";

export type ViewCampaign = {
    id: string;
    name: string;
    status: "draft" | "active" | "paused" | "completed";
    whatsapp_connection_id?: string | null;
    timezone: string;
    send_days: string[];
    send_window_start: string;
    send_window_end: string;
    stop_on_reply: boolean;
    schedule?: CampaignSchedule;
    daily_limit?: number | null;
    created_at: string;
    steps: ({
        step_order: number;
        delay_days: number;
        delay_hours: number;
        whatsapp_template: string;
        whatsapp_language: string;
        whatsapp_params: string[];
        variants?: unknown;
        whatsapp_send_if?: string | null;
    } & StepTiming)[];
    counts: {
        total: number;
        finished: number;
        pending: number;
        queued: number;
        sent: number;
        replied: number;
        unsubscribed: number;
        failed: number;
    };
};

export type ViewTemplate = {
    name: string;
    language: string;
    status: string;
    body_text?: string | null;
    header_format?: string | null;
    components?: RawMetaComponent[] | null;
    connection_id?: string | null;
};

type LeadItem = {
    id: string;
    lead_id: string;
    name: string | null;
    company: string | null;
    phone: string | null;
    /** every number of the lead, in the order they are tried */
    numbers?: { number: string; state: "not_on_whatsapp" | "in_use" | "next" | "spare" }[];
    status: string;
    step: number;
    next_send_at: string | null;
    sent_at: string | null;
    updated_at: string | null;
    failure_category: string | null;
    error_reason: string | null;
    error_guidance: string | null;
};

const STATUS_TONE: Record<string, "slate" | "green" | "amber" | "blue" | "red"> = {
    draft: "slate",
    active: "green",
    paused: "amber",
    completed: "blue",
    pending: "slate",
    queued: "blue",
    sent: "blue",
    replied: "green",
    unsubscribed: "amber",
    failed: "red",
};

const STATUS_OPTIONS = [
    { value: "all", label: "All statuses" },
    { value: "pending", label: "Pending" },
    { value: "queued", label: "Queued" },
    { value: "sent", label: "Sent" },
    { value: "replied", label: "Replied" },
    { value: "unsubscribed", label: "Opted out" },
    { value: "failed", label: "Failed" },
    { value: "not_on_whatsapp", label: "Not on WhatsApp" },
];
const NOT_ON = new Set(["not_on_whatsapp", "invalid"]);

/** One label per lead: "failed" says little when what matters is that no number of theirs is on WhatsApp. */
function LeadStatus({ l }: { l: LeadItem }) {
    const off = l.status === "failed" && NOT_ON.has(l.failure_category ?? "");
    return <Badge tone={off ? "amber" : (STATUS_TONE[l.status] ?? "slate")}>{off ? "Not on WhatsApp" : l.status}</Badge>;
}

/** The lead's numbers and what is known about each. With one working number it is just the number. */
function Numbers({ l }: { l: LeadItem }) {
    const list = l.numbers?.length ? l.numbers : l.phone ? [{ number: l.phone, state: "spare" as const }] : [];
    if (!list.length) return <>—</>;
    const say = { not_on_whatsapp: "not on WhatsApp", in_use: list.length > 1 ? "in use" : "", next: list.some((n) => n.state === "not_on_whatsapp") ? "next to try" : "", spare: list.length > 1 ? "spare" : "" };
    return (
        <span className="block space-y-0.5">
            {list.map((n) => (
                <span key={n.number} className="block whitespace-nowrap">
                    <span className={n.state === "not_on_whatsapp" ? "text-fg-3 line-through" : undefined}>{n.number}</span>
                    {say[n.state] && <span className={cx("ml-1.5 font-sans text-[11px]", n.state === "not_on_whatsapp" ? "text-warning" : "text-fg-3")}>{say[n.state]}</span>}
                </span>
            ))}
        </span>
    );
}

const PAGE_SIZE = 50;

function formatParamLabel(p: string): string {
    if (p === OPTIONAL_BLANK) return "Left empty";
    const src = parseParam(p);
    if (src.kind === "ai") return src.instruction ? `AI: ${src.instruction}` : "AI writes it";
    if (/^\{\{\s*[^{}]+?\s*\}\}$/.test(p.trim())) return `Field: ${p.trim()}`;
    return p || "(empty)";
}

export function CampaignViewModal({
    campaign,
    templates,
    sendingNumber,
    onClose,
    onPauseAndEdit,
    onChanged,
    onFollowUp,
}: {
    campaign: ViewCampaign;
    templates: ViewTemplate[];
    sendingNumber?: string | null;
    onClose: () => void;
    onPauseAndEdit?: () => void;
    /** a step's A/B test was ended */
    onChanged?: () => void;
    /** a follow-up list was made: start a campaign with it */
    onFollowUp?: (listId: string) => void;
}) {
    const [tab, setTab] = useState<"steps" | "leads">("steps");
    const [statusFilter, setStatusFilter] = useState("all");
    const [items, setItems] = useState<LeadItem[]>([]);
    const [total, setTotal] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [loadingLeads, setLoadingLeads] = useState(false);
    const [leadError, setLeadError] = useState<string | null>(null);
    const [funnel, setFunnel] = useState<DeliveryFunnel | null>(null);
    const [loadingFunnel, setLoadingFunnel] = useState(true);
    const [versions, setVersions] = useState<VersionResult[]>([]);
    const [clicked, setClicked] = useState(0);
    const [working, setWorking] = useState<string | null>(null);

    const post = async (url: string, method: string, body: unknown) => {
        const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
        return json;
    };
    const keep = async (step_order: number, version: "a" | "b") => {
        setWorking(`keep${step_order}${version}`);
        try {
            await post(`/api/whatsapp/campaigns/${campaign.id}`, "PATCH", { keep: { step_order, version } });
            toast(`Version ${version.toUpperCase()} is now used for everyone`);
            onChanged?.();
        } catch (e: any) {
            toast("Couldn't change the step", { description: e.message, tone: "error" });
            setWorking(null);
        }
    };
    const followUp = async (segment: Segment) => {
        setWorking(segment);
        try {
            const out = await post(`/api/whatsapp/campaigns/${campaign.id}/segment`, "POST", { segment });
            toast(`${out.count} ${out.count === 1 ? "person" : "people"} saved as a list`, { description: out.name });
            onFollowUp?.(out.list_id);
        } catch (e: any) {
            toast("Couldn't make the list", { description: e.message, tone: "error" });
        } finally {
            setWorking(null);
        }
    };

    useEffect(() => {
        let active = true;
        setLoadingFunnel(true);
        fetch(`/api/whatsapp/campaigns/${campaign.id}/funnel`, { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((json) => {
                if (!active) return;
                setFunnel(json?.funnel ?? json ?? null);
                setVersions(Array.isArray(json?.versions) ? json.versions : []);
                setClicked(Number(json?.clicked) || 0);
            })
            .catch(() => {
                if (active) setFunnel(null);
            })
            .finally(() => {
                if (active) setLoadingFunnel(false);
            });
        return () => {
            active = false;
        };
    }, [campaign.id]);

    const fetchLeads = useCallback(
        async (offset: number, replace: boolean) => {
            setLoadingLeads(true);
            setLeadError(null);
            try {
                const res = await fetch(
                    `/api/whatsapp/campaigns/${campaign.id}/leads?status=${encodeURIComponent(statusFilter)}&limit=${PAGE_SIZE}&offset=${offset}`,
                    { cache: "no-store" },
                );
                const json = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
                const next = Array.isArray(json?.items) ? (json.items as LeadItem[]) : [];
                setItems((prev) => (replace ? next : [...prev, ...next]));
                setTotal(Number(json?.total) || 0);
                setHasMore(Boolean(json?.has_more));
            } catch (e: any) {
                setLeadError(e?.message || "Could not load leads.");
            } finally {
                setLoadingLeads(false);
            }
        },
        [campaign.id, statusFilter],
    );

    useEffect(() => {
        if (tab !== "leads") return;
        fetchLeads(0, true);
    }, [tab, fetchLeads]);

    return (
        <Modal
            open
            onClose={onClose}
            width={920}
            title={
                <span className="flex flex-wrap items-center gap-2">
                    <span className="truncate">{campaign.name}</span>
                    <Badge tone={STATUS_TONE[campaign.status] ?? "slate"} dot>
                        {campaign.status}
                    </Badge>
                </span>
            }
            description={`Read-only view · created ${fmtDate(campaign.created_at)}. Looking here changes nothing.`}
            footer={
                <div className="flex w-full flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-fg-3">
                        {sendingNumber ? `Sending from ${sendingNumber}` : "Sending from default WhatsApp number"}
                        {campaign.daily_limit ? ` · limit ${campaign.daily_limit}/day` : ""}
                    </span>
                    <div className="flex flex-wrap gap-2">
                        {campaign.status === "active" && onPauseAndEdit && (
                            <Button size="sm" variant="secondary" onClick={onPauseAndEdit}>
                                Pause and edit
                            </Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={onClose}>
                            Close
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
                    {[
                        ["Leads", campaign.counts.total],
                        ["Waiting", campaign.counts.pending + campaign.counts.queued + Math.max(0, campaign.counts.sent - campaign.counts.finished)],
                        ["Finished", campaign.counts.finished],
                        ["Replied", campaign.counts.replied],
                        ["Opted out", campaign.counts.unsubscribed],
                        ["Failed", campaign.counts.failed],
                    ].map(([label, n]) => (
                        <div key={String(label)} className="glass-inset rounded-xl px-2 py-2">
                            <p className={cx("text-[15px] font-semibold tabular-nums", label === "Failed" && Number(n) > 0 ? "text-danger" : "text-fg")}>{n}</p>
                            <p className="text-[11px] text-fg-3">{label}</p>
                        </div>
                    ))}
                </div>

                <div className="glass-inset flex flex-wrap gap-x-5 gap-y-1.5 rounded-xl px-3.5 py-2.5 text-[12px] text-fg-2">
                    <span className="inline-flex items-center gap-1.5">
                        <Clock size={13} className="text-fg-3" />
                        {hoursText(campaignHours(campaign))}, {campaign.schedule?.lead_time ? "each lead's local time" : zoneText(campaign.timezone)}
                    </span>
                    {extraFacts(campaign).map((f) => (
                        <span key={f}>{f}</span>
                    ))}
                    <span>{campaign.stop_on_reply ? "Stops on reply" : "Continues after reply"}</span>
                    {!campaign.schedule?.limit && <span>No limit besides WhatsApp&apos;s own</span>}
                </div>

                {/* Delivery Funnel (Item 15) — CSS width transitions, zero heavy charting lib */}
                <div className="glass-inset rounded-xl p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-3">Delivery funnel</p>
                        {funnel && (
                            <span className="text-[11.5px] tabular-nums text-fg-3">
                                {funnel.sent} sent
                            </span>
                        )}
                    </div>
                    {loadingFunnel ? (
                        <div className="space-y-2 animate-pulse" aria-busy="true" aria-label="Loading delivery funnel">
                            <div className="h-2.5 w-full rounded-full bg-tint/[0.06]" />
                            <div className="grid grid-cols-4 gap-2">
                                {[0, 1, 2, 3].map((k) => (
                                    <div key={k} className="h-8 rounded-lg bg-tint/[0.06]" />
                                ))}
                            </div>
                        </div>
                    ) : funnel && funnel.sent > 0 ? (
                        <>
                            <div className="flex h-2 w-full overflow-hidden rounded-full bg-tint/[0.06]">
                                <div
                                    className="h-full bg-emerald-500/80 transition-[width] duration-500 ease-out"
                                    style={{ width: `${(funnel.delivered / (funnel.sent + funnel.failed)) * 100}%` }}
                                    title={`Delivered: ${funnel.delivered_pct}%`}
                                />
                                <div
                                    className="h-full bg-red-500/70 transition-[width] duration-500 ease-out"
                                    style={{ width: `${(funnel.failed / (funnel.sent + funnel.failed)) * 100}%` }}
                                    title={`Failed: ${funnel.failed_pct}%`}
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                {[
                                    ["Delivered", funnel.delivered, funnel.delivered_pct],
                                    ["Read", funnel.read, funnel.read_pct],
                                    ["Replied", funnel.replied, funnel.replied_pct],
                                    ["Failed", funnel.failed, funnel.failed_pct],
                                ].map(([label, count, pct]) => (
                                    <div key={String(label)} className="rounded-lg border px-2.5 py-1.5" style={{ borderColor: "var(--line)" }}>
                                        <p className={cx("text-[13px] font-semibold tabular-nums", label === "Failed" && Number(count) > 0 ? "text-danger" : "text-fg")}>
                                            {count} <span className="text-[11px] font-normal text-fg-3">({pct}%)</span>
                                        </p>
                                        <p className="text-[10.5px] text-fg-3">{label}</p>
                                    </div>
                                ))}
                            </div>
                            {Array.isArray(funnel.failures_by_reason) && funnel.failures_by_reason.length > 0 && (
                                <details className="group pt-1">
                                    <summary className="cursor-pointer select-none text-[11.5px] font-medium text-fg-3 transition-colors hover:text-fg">
                                        Failure breakdown ({funnel.failures_by_reason.length})
                                    </summary>
                                    <div className="mt-2 space-y-1">
                                        {funnel.failures_by_reason.map((f) => (
                                            <div key={`${f.category}:${f.reason}`} className="flex items-center justify-between gap-2 text-[11.5px]">
                                                <span className="min-w-0 truncate text-fg-2">{f.reason}</span>
                                                <span className="shrink-0 tabular-nums text-fg-3">{f.count}</span>
                                            </div>
                                        ))}
                                    </div>
                                </details>
                            )}
                        </>
                    ) : (
                        <p className="text-[12px] text-fg-3">No sent messages yet. Delivery metrics appear once this campaign starts sending.</p>
                    )}
                    {clicked > 0 && (
                        <p className="text-[12px] text-fg-2">
                            {clicked} {clicked === 1 ? "person" : "people"} clicked a button link.
                        </p>
                    )}
                </div>

                {funnel && funnel.sent > 0 && onFollowUp && (
                    <div className="glass-inset rounded-xl p-3.5">
                        <p className="text-[13px] font-semibold text-fg">Follow up with some of them</p>
                        <p className="mt-0.5 text-[12px] text-fg-3">Saves them as a lead list and opens a new campaign for it. People who replied or opted out are left out.</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                            {(Object.keys(SEGMENTS) as Segment[]).map((k) => (
                                <Button key={k} size="sm" variant="secondary" loading={working === k} disabled={!!working} onClick={() => followUp(k)}>
                                    {SEGMENTS[k].label}
                                </Button>
                            ))}
                        </div>
                    </div>
                )}

                <div className="inline-flex rounded-lg border p-0.5" style={{ borderColor: "var(--line)", background: "rgba(255,255,255,0.02)" }}>
                    <button
                        type="button"
                        onClick={() => setTab("steps")}
                        className={cx(
                            "inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition-all duration-150 active:scale-[0.98]",
                            tab === "steps" ? "bg-surface-2 text-fg shadow-sm" : "text-fg-3 hover:text-fg",
                        )}
                    >
                        <Layers size={13} /> Steps ({campaign.steps.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => setTab("leads")}
                        className={cx(
                            "inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition-all duration-150 active:scale-[0.98]",
                            tab === "leads" ? "bg-surface-2 text-fg shadow-sm" : "text-fg-3 hover:text-fg",
                        )}
                    >
                        <Users size={13} /> Leads ({campaign.counts.total})
                    </button>
                </div>

                {tab === "steps" ? (
                    <div className="space-y-3">
                        {campaign.steps.map((s) => {
                            const tpl = templates.find(
                                (t) => t.name === s.whatsapp_template && (t.language || "en") === (s.whatsapp_language || "en"),
                            );
                            const parsed = parseTemplateComponents(tpl?.components, {
                                body_text: tpl?.body_text,
                                header_format: tpl?.header_format,
                            });
                            const previewValues = (s.whatsapp_params || []).map((p, idx) => {
                                const src = parseParam(p);
                                if (src.kind === "ai") return `[AI line ${idx + 1}]`;
                                return p || parsed.samples[idx] || `{{${idx + 1}}}`;
                            });
                            const previewProps = buildPreviewFromTemplate(parsed, previewValues);
                            const second = versionB(s.variants);
                            const results = versions.filter((v) => v.step_order === s.step_order);
                            return (
                                <div key={s.step_order} className="glass-inset grid gap-4 rounded-xl p-3.5 md:grid-cols-[minmax(0,1fr)_320px]">
                                    <div className="min-w-0 space-y-2.5">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <p className="text-[13.5px] font-semibold text-fg">Step {s.step_order}</p>
                                            <Badge tone={tpl?.status === "APPROVED" ? "green" : "amber"}>
                                                {tpl?.status ? tpl.status.toLowerCase() : "unknown"}
                                            </Badge>
                                            {s.step_order > 1 && (
                                                <span className="text-[11.5px] tabular-nums text-fg-3">
                                                    {stepWhen(s, campaign.timezone)}
                                                </span>
                                            )}
                                        </div>
                                        <p className="truncate font-mono text-[12px] text-fg-2">
                                            {s.whatsapp_template} ({s.whatsapp_language || "en"})
                                        </p>
                                        {s.step_order > 1 && isSendIf(s.whatsapp_send_if) && <p className="text-[12px] text-fg-2">Goes to: {SEND_IF[s.whatsapp_send_if].toLowerCase()}</p>}
                                        {second && (
                                            <div className="space-y-1.5 rounded-lg border p-2.5" style={{ borderColor: "var(--line)" }}>
                                                <p className="text-[12px] text-fg-2">
                                                    Testing two messages: <span className="font-mono">{s.whatsapp_template}</span> (A) and <span className="font-mono">{second.template}</span> (B), about half each.
                                                </p>
                                                {(["a", "b"] as const).map((v) => {
                                                    const r = results.find((x) => x.version === v);
                                                    return (
                                                        <div key={v} className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-fg-3">
                                                            <span className="tabular-nums">
                                                                {v.toUpperCase()}: {r ? `${r.sent} sent, ${r.read} read, ${r.replied} replied${r.clicked ? `, ${r.clicked} clicked` : ""}` : "nothing sent yet"}
                                                            </span>
                                                            {onChanged && campaign.status !== "completed" && (
                                                                <Button size="sm" variant="ghost" loading={working === `keep${s.step_order}${v}`} disabled={!!working} onClick={() => keep(s.step_order, v)}>
                                                                    Use {v.toUpperCase()} for everyone
                                                                </Button>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                        {s.whatsapp_params?.length > 0 ? (
                                            <div className="space-y-1.5 pt-1">
                                                <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-3">Variable mapping</p>
                                                {s.whatsapp_params.map((p, idx) => (
                                                    <div key={idx} className="flex items-start gap-2 text-[12px]">
                                                        <span className="shrink-0 rounded bg-tint/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-fg-3">
                                                            {rowSlots(tpl)[idx]?.label ?? `{{${idx + 1}}}`}
                                                        </span>
                                                        <span className="min-w-0 break-words text-fg-2">{formatParamLabel(p)}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="text-[12px] text-fg-3">No variables in this template.</p>
                                        )}
                                    </div>
                                    <div className="min-w-0">
                                        <WaPreview {...previewProps} compact />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="w-[180px]">
                                <Select
                                    value={statusFilter}
                                    onChange={(e) => setStatusFilter(e.target.value)}
                                    options={STATUS_OPTIONS}
                                />
                            </div>
                            {statusFilter === "not_on_whatsapp" && <p className="min-w-0 flex-1 text-[12px] text-fg-3">Meta has no check before sending. The first message to a number shows it, and after that it isn&apos;t tried again in any campaign.</p>}
                            <span className="text-[12px] tabular-nums text-fg-3">
                                Showing {items.length} of {total}
                            </span>
                        </div>
                        {leadError && <Callout tone="red" title="Could not load leads">{leadError}</Callout>}
                        {loadingLeads && items.length === 0 ? (
                            <div className="space-y-2 rounded-xl border p-3 animate-pulse" style={{ borderColor: "var(--line)" }} aria-busy="true" aria-label="Loading leads">
                                {[0, 1, 2, 3, 4].map((i) => (
                                    <div key={i} className="flex items-center justify-between gap-4 py-1.5">
                                        <div className="h-3.5 w-36 rounded bg-tint/[0.08]" />
                                        <div className="h-3.5 w-28 rounded bg-tint/[0.06]" />
                                        <div className="h-5 w-16 rounded-full bg-tint/[0.06]" />
                                        <div className="hidden h-3.5 w-20 rounded bg-tint/[0.06] sm:block" />
                                    </div>
                                ))}
                            </div>
                        ) : items.length === 0 ? (
                            <EmptyState icon={Users} title="No leads found" description={statusFilter === "all" ? "Add leads to this campaign to see them here." : "No enrolled leads match that status."} />
                        ) : (
                            <>
                                {/* Desktop table */}
                                <div className="hidden w-full overflow-x-auto rounded-xl border md:block" style={{ borderColor: "var(--line)" }}>
                                    <table className="w-full min-w-[680px] text-left text-[12px]">
                                        <thead className="border-b text-[10.5px] uppercase tracking-wider text-fg-3" style={{ borderColor: "var(--line)" }}>
                                            <tr>
                                                <th className="px-3 py-2 font-medium">Lead</th>
                                                <th className="px-3 py-2 font-medium">Phone</th>
                                                <th className="px-3 py-2 font-medium">Status</th>
                                                <th className="px-3 py-2 font-medium">Step</th>
                                                <th className="px-3 py-2 font-medium">Next send</th>
                                                <th className="px-3 py-2 font-medium">Note</th>
                                                <th className="px-3 py-2 text-right font-medium">Chat</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y" style={{ borderColor: "var(--line)" }}>
                                            {items.map((l) => (
                                                <tr key={l.id} className="align-top">
                                                    <td className="px-3 py-2.5">
                                                        <p className="font-medium text-fg">{l.name || "Unnamed"}</p>
                                                        {l.company && <p className="text-[11px] text-fg-3">{l.company}</p>}
                                                    </td>
                                                    <td className="px-3 py-2.5 font-mono text-[11.5px] tabular-nums text-fg-2">
                                                        <Numbers l={l} />
                                                    </td>
                                                    <td className="px-3 py-2.5">
                                                        <LeadStatus l={l} />
                                                    </td>
                                                    <td className="px-3 py-2.5 tabular-nums text-fg-2">Step {l.step}</td>
                                                    <td className="px-3 py-2.5 text-fg-3">
                                                        {l.next_send_at ? fmtDate(l.next_send_at, true) : "—"}
                                                    </td>
                                                    <td className="max-w-[220px] px-3 py-2.5">
                                                        {l.error_reason ? (
                                                            <span className={cx("inline-flex items-start gap-1", l.status === "failed" ? "text-danger" : "text-warning")} title={l.error_guidance || undefined}>
                                                                <Info size={12} className="mt-0.5 shrink-0" />
                                                                <span className="break-words">{l.error_reason}</span>
                                                            </span>
                                                        ) : (
                                                            <span className="text-fg-3">—</span>
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                                        {l.phone ? (
                                                            <Link
                                                                href={`/dashboard/whatsapp/messages?contact=${encodeURIComponent(l.phone)}`}
                                                                className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-[#10B981] hover:underline"
                                                            >
                                                                <MessageSquare size={12} /> Open
                                                            </Link>
                                                        ) : (
                                                            <span className="text-fg-3">—</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Mobile stacked cards (375px safe) */}
                                <div className="space-y-2 md:hidden">
                                    {items.map((l) => (
                                        <div key={l.id} className="glass-inset space-y-1.5 rounded-xl p-3 text-[12px]">
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0">
                                                    <p className="truncate font-semibold text-fg">{l.name || "Unnamed"}</p>
                                                    <div className="font-mono text-[11.5px] tabular-nums text-fg-3">
                                                        <Numbers l={l} />
                                                    </div>
                                                </div>
                                                <LeadStatus l={l} />
                                            </div>
                                            <p className="text-[11.5px] text-fg-3">
                                                Step {l.step}
                                                {l.next_send_at ? ` · next ${fmtDate(l.next_send_at, true)}` : ""}
                                            </p>
                                            {l.error_reason && (
                                                <p className={cx("break-words text-[11.5px]", l.status === "failed" ? "text-danger" : "text-warning")}>{l.error_reason}</p>
                                            )}
                                            {l.phone && (
                                                <Link
                                                    href={`/dashboard/whatsapp/messages?contact=${encodeURIComponent(l.phone)}`}
                                                    className="inline-flex min-h-[32px] items-center gap-1 text-[12px] font-medium text-[#10B981]"
                                                >
                                                    <ExternalLink size={12} /> Open conversation
                                                </Link>
                                            )}
                                        </div>
                                    ))}
                                </div>

                                {hasMore && (
                                    <div className="flex justify-center pt-1">
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            loading={loadingLeads}
                                            onClick={() => fetchLeads(items.length, false)}
                                        >
                                            Load more ({total - items.length} left)
                                        </Button>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                )}
            </div>
        </Modal>
    );
}
