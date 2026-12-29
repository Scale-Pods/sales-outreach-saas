"use client";

import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, Search, Users, X } from "lucide-react";
import { Badge, Button, Card, Input, Select, fmtDate, toast } from "@/components/saas/ui";
import { DateRangePicker, setDateRange } from "@/components/ui/date-range-picker";
import { Pager } from "@/components/ui/pager";

type CallRow = {
    call_no: number;
    status: string;
    scheduled_for: string;
    started_at: string | null;
    sentiment: string | null;
    note: string | null;
    call_id: string | null;
    error: string | null;
    duration_seconds: number | null;
    recording_url: string | null;
    lead_status: string | null;
    call_reply_track: boolean | null;
};
export type LeadRow = {
    campaign_lead_id: string;
    first_name: string | null;
    last_name: string | null;
    company: string | null;
    phone: string | null;
    email: string | null;
    last_sentiment: string | null;
    voice_lead_status: string | null;
    crm_status: string;
    total_calls: number;
    connected_calls: number;
    first_call_at: string | null;
    first_connected_at: string | null;
    last_call_at: string | null;
    voice_stop_reason: string | null;
    call_reply_track: boolean;
    call_reply_tracked_at: string | null;
    call_reply_duration_seconds: number | null;
    next_call_at: string | null;
    calls: CallRow[];
    /** the one manual retry of this lead is used */
    retried?: boolean;
};

export const STATUS_TONE: Record<string, "green" | "amber" | "red" | "slate" | "blue" | "violet" | "teal"> = {
    scheduled: "slate",
    dialing: "blue",
    ringing: "blue",
    in_progress: "teal",
    completed: "green",
    no_answer: "amber",
    busy: "amber",
    voicemail: "violet",
    failed: "red",
    cancelled: "slate",
    skipped: "slate",
};

export type LeadFilters = { q: string; outcome: string; sentiment: string; contacted: string; page: number };
export const EMPTY_FILTERS: LeadFilters = { q: "", outcome: "", sentiment: "", contacted: "", page: 0 };
export const LEADS_PER_PAGE = 25;

const OUTCOMES = [
    { value: "", label: "All call results" },
    { value: "not_called", label: "Not called yet" },
    { value: "connected", label: "Connected" },
    { value: "missed", label: "Called, not connected" },
    { value: "stopped", label: "Stopped" },
];
const SENTIMENTS = [{ value: "", label: "All sentiments" }, ...["positive", "curious", "neutral", "hesitant", "negative"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))];
const CONTACTED = [
    { value: "", label: "Contacted: any" },
    { value: "yes", label: "Contacted" },
    { value: "no", label: "Not contacted" },
];

const LIVE = ["dialing", "ringing", "in_progress"];
const label = (s: string) => s.replace(/_/g, " ");
const isPlaceholderEmail = (e: string | null) => !e || e.endsWith("@phone.invalid");
const nameOf = (l: LeadRow) => [l.first_name, l.last_name].filter(Boolean).join(" ") || "—";

function nextCall(l: LeadRow, active: boolean) {
    if (!l.next_call_at) return l.voice_stop_reason ? `Stopped (${label(l.voice_stop_reason)})` : l.call_reply_track ? "Done (contacted)" : "—";
    if (!active) return `${fmtDate(l.next_call_at, true)} · after launch`;
    return new Date(l.next_call_at).getTime() <= Date.now() + 15000 ? "Now (waiting for a line / calling hours)" : fmtDate(l.next_call_at, true);
}

function CallBadges({ lead }: { lead: LeadRow }) {
    if (!lead.calls.length) return <span className="text-fg-3">—</span>;
    return (
        <div className="flex flex-wrap gap-1">
            {lead.calls.map((x) => (
                <Badge key={x.call_no} tone={STATUS_TONE[x.status] ?? "slate"} dot={LIVE.includes(x.status)}>
                    {x.call_no}: {label(x.status)}
                </Badge>
            ))}
        </div>
    );
}

const Contacted = ({ lead }: { lead: LeadRow }) =>
    lead.call_reply_track ? <Badge tone="amber">Yes · {Math.round(lead.call_reply_duration_seconds ?? 0)}s</Badge> : <span className="text-fg-3">No</span>;

const COLUMNS = ["Lead", "Phone", "Calls", "Lead status", "Sentiment", "Contacted", "Last call", "Next call"];

/** The campaign's leads: filters, a table (cards on narrower screens) and pages. Filtering happens on the server. */
export function CampaignLeads({
    leads, matching, total, active, filters, onFilters, loading, campaignId, onChanged,
}: {
    leads: LeadRow[];
    matching: number;
    total: number;
    active: boolean;
    filters: LeadFilters;
    onFilters: (f: LeadFilters) => void;
    loading: boolean;
    campaignId?: string;
    onChanged?: () => void;
}) {
    const [open, setOpen] = useState<string | null>(null);
    const set = (p: Partial<LeadFilters>) => onFilters({ ...filters, page: 0, ...p });
    const filtered = !!(filters.q || filters.outcome || filters.sentiment || filters.contacted);
    const toggle = (id: string) => setOpen(open === id ? null : id);

    return (
        <Card title={`Leads (${matching.toLocaleString()}${matching !== total ? ` of ${total.toLocaleString()}` : ""})`} description="Open a lead to see each call: status, duration, AI sentiment, note and recording." icon={Users} actions={<DateRangePicker />}>
            {total === 0 ? (
                <p className="text-[12.5px] text-fg-3">No leads yet.</p>
            ) : (
                <>
                    <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(200px,1fr)_180px_170px_170px_auto]">
                        <div className="relative sm:col-span-2 xl:col-span-1">
                            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
                            <Input className="!pl-9" placeholder="Search name, phone, company, email" aria-label="Search leads" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
                        </div>
                        <Select aria-label="Call result" value={filters.outcome} onChange={(e) => set({ outcome: e.target.value })} options={OUTCOMES} />
                        <Select aria-label="Sentiment" value={filters.sentiment} onChange={(e) => set({ sentiment: e.target.value })} options={SENTIMENTS} />
                        <Select aria-label="Contacted" value={filters.contacted} onChange={(e) => set({ contacted: e.target.value })} options={CONTACTED} />
                        {filtered && (
                            <Button size="sm" variant="ghost" icon={X} onClick={() => set({ q: "", outcome: "", sentiment: "", contacted: "" })}>
                                Clear
                            </Button>
                        )}
                    </div>

                    {leads.length === 0 ? (
                        <div className="rounded-xl border border-line px-4 py-8 text-center">
                            <p className="text-[13px] text-fg-2">{loading ? "Loading…" : "No leads match these filters."}</p>
                            {!loading && (
                                <Button size="sm" variant="secondary" className="mt-3" onClick={() => (set({ q: "", outcome: "", sentiment: "", contacted: "" }), setDateRange({ preset: "all" }))}>
                                    Show all {total.toLocaleString()} leads
                                </Button>
                            )}
                        </div>
                    ) : (
                        <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
                            {/* wide screens */}
                            <div className="hidden overflow-x-auto rounded-xl border border-line xl:block">
                                <table className="w-full min-w-[900px] text-left text-[12.5px]">
                                    <thead className="bg-surface-2">
                                        <tr className="text-[11.5px] text-fg-3">
                                            {COLUMNS.map((h) => (
                                                <th key={h} scope="col" className="whitespace-nowrap px-3 py-2.5 font-semibold">{h}</th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {leads.map((l) => {
                                            const isOpen = open === l.campaign_lead_id;
                                            return (
                                                <Fragment key={l.campaign_lead_id}>
                                                    <tr className="cursor-pointer border-t border-line align-top hover:bg-tint/[0.03]" onClick={() => toggle(l.campaign_lead_id)}>
                                                        <td className="max-w-[220px] px-3 py-2.5">
                                                            <button type="button" aria-expanded={isOpen} className="flex min-w-0 max-w-full items-start gap-2 text-left">
                                                                {isOpen ? <ChevronDown size={14} className="mt-0.5 shrink-0" /> : <ChevronRight size={14} className="mt-0.5 shrink-0" />}
                                                                <span className="min-w-0">
                                                                    <span className="block truncate font-semibold text-fg">{nameOf(l)}</span>
                                                                    {l.company && <span className="block truncate text-[11.5px] text-fg-3">{l.company}</span>}
                                                                </span>
                                                            </button>
                                                        </td>
                                                        <td className="whitespace-nowrap px-3 py-2.5 text-fg-2">{l.phone || "—"}</td>
                                                        <td className="px-3 py-2.5"><CallBadges lead={l} /></td>
                                                        <td className="px-3 py-2.5 text-fg-2">{l.voice_lead_status || "—"}</td>
                                                        <td className="px-3 py-2.5 capitalize text-fg">{l.last_sentiment ? label(l.last_sentiment) : "—"}</td>
                                                        <td className="px-3 py-2.5"><Contacted lead={l} /></td>
                                                        <td className="px-3 py-2.5 text-fg-2">{l.last_call_at ? fmtDate(l.last_call_at, true) : "—"}</td>
                                                        <td className="px-3 py-2.5 text-fg-2">{nextCall(l, active)}</td>
                                                    </tr>
                                                    {isOpen && (
                                                        <tr>
                                                            <td colSpan={COLUMNS.length} className="px-3 pb-3">
                                                                <LeadCalls lead={l} campaignId={campaignId} onChanged={onChanged} />
                                                            </td>
                                                        </tr>
                                                    )}
                                                </Fragment>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {/* phones, tablets and small laptops */}
                            <ul className="grid grid-cols-1 items-start gap-2 md:grid-cols-2 xl:hidden">
                                {leads.map((l) => {
                                    const isOpen = open === l.campaign_lead_id;
                                    return (
                                        <li key={l.campaign_lead_id} className="min-w-0 rounded-xl border border-line">
                                            <button type="button" aria-expanded={isOpen} onClick={() => toggle(l.campaign_lead_id)} className="block w-full space-y-2 px-3 py-3 text-left text-[12.5px]">
                                                <span className="flex items-start justify-between gap-2">
                                                    <span className="min-w-0">
                                                        <span className="block truncate font-semibold text-fg">{nameOf(l)}</span>
                                                        <span className="block truncate text-[11.5px] text-fg-3">{[l.phone, l.company].filter(Boolean).join(" · ")}</span>
                                                    </span>
                                                    {isOpen ? <ChevronDown size={15} className="shrink-0" /> : <ChevronRight size={15} className="shrink-0" />}
                                                </span>
                                                <CallBadges lead={l} />
                                                <span className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11.5px]">
                                                    <span className="text-fg-3">Status <b className="font-medium text-fg">{l.voice_lead_status || "—"}</b></span>
                                                    <span className="text-fg-3">Sentiment <b className="font-medium capitalize text-fg">{l.last_sentiment ? label(l.last_sentiment) : "—"}</b></span>
                                                    <span className="text-fg-3">Contacted <b className="font-medium text-fg">{l.call_reply_track ? "Yes" : "No"}</b></span>
                                                    <span className="col-span-2 text-fg-3">Next call <b className="font-medium text-fg">{nextCall(l, active)}</b></span>
                                                </span>
                                            </button>
                                            {isOpen && (
                                                <div className="px-2 pb-2">
                                                    <LeadCalls lead={l} campaignId={campaignId} onChanged={onChanged} />
                                                </div>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    )}
                    <Pager page={filters.page} pageSize={LEADS_PER_PAGE} total={matching} onPage={(page) => onFilters({ ...filters, page })} />
                </>
            )}
        </Card>
    );
}

const RETRY_OK = ["failed", "no_answer", "busy"];

function LeadCalls({ lead, campaignId, onChanged }: { lead: LeadRow; campaignId?: string; onChanged?: () => void }) {
    const [retrying, setRetrying] = useState(false);
    // one retry per lead, for the latest call that did not connect
    // (later calls still waiting for their day do not matter: it is the latest call that did not connect)
    const last = [...lead.calls].filter((x) => RETRY_OK.includes(x.status)).sort((a, b) => b.call_no - a.call_no)[0];
    const canRetry = !!campaignId && !!last && !lead.calls.some((x) => LIVE.includes(x.status)) && !lead.retried && !lead.voice_stop_reason;
    const retry = async () => {
        setRetrying(true);
        try {
            const r = await fetch(`/api/voice/campaigns/${campaignId}/leads/${lead.campaign_lead_id}/retry`, { method: "POST" });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || `Could not retry (${r.status})`);
            toast("Retry queued", { description: d.waiting });
            onChanged?.();
        } catch (e) {
            toast("Could not retry the call", { description: (e as Error).message, tone: "error" });
        } finally {
            setRetrying(false);
        }
    };
    return (
        <div className="glass-inset space-y-3 rounded-xl p-3 sm:p-4">
            <div className="flex flex-wrap gap-x-6 gap-y-1 break-all text-[12px] text-fg-2">
                {!isPlaceholderEmail(lead.email) && <span>Email: {lead.email}</span>}
                <span>First call: {lead.first_call_at ? fmtDate(lead.first_call_at, true) : "—"}</span>
                <span>First connected: {lead.first_connected_at ? fmtDate(lead.first_connected_at, true) : "—"}</span>
                <span>CRM: {label(lead.crm_status)}</span>
                {lead.call_reply_track && <span>Contacted: {lead.call_reply_tracked_at ? fmtDate(lead.call_reply_tracked_at, true) : "yes"}</span>}
            </div>
            {lead.calls.map((x) => (
                <div key={x.call_no} className="rounded-lg border border-line px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="font-bold text-fg">Call {x.call_no}</span>
                        <Badge tone={STATUS_TONE[x.status] ?? "slate"} dot={LIVE.includes(x.status)}>{label(x.status)}</Badge>
                        {x.sentiment && <Badge tone="violet">{label(x.sentiment)}</Badge>}
                        {x.call_reply_track && <Badge tone="amber">contacted</Badge>}
                        <span className="text-fg-3">
                            {x.started_at ? fmtDate(x.started_at, true) : `planned ${fmtDate(x.scheduled_for, true)}`}
                            {x.duration_seconds != null ? ` · ${Math.round(Number(x.duration_seconds))}s` : ""}
                        </span>
                    </div>
                    {x.note && <p className="mt-2 whitespace-pre-line text-[12.5px] leading-relaxed text-fg-2">{x.note}</p>}
                    {x.error && <p className="mt-1 break-words text-[12px]" style={{ color: "rgb(var(--danger))" }}>{x.error}</p>}
                    {last && x.call_no === last.call_no && RETRY_OK.includes(x.status) && (
                        canRetry ? (
                            <Button size="sm" variant="secondary" className="mt-2" loading={retrying} onClick={retry}>Retry this call now</Button>
                        ) : lead.retried ? (
                            <p className="mt-2 text-[11.5px] text-fg-3">Retried once. A call can be retried one time per lead.</p>
                        ) : null
                    )}
                    {x.call_id && (x.recording_url || x.status === "completed") && <audio controls preload="none" src={`/api/voice/recordings/${x.call_id}`} className="mt-2 h-9 w-full max-w-md" />}
                </div>
            ))}
            {!lead.calls.length && <p className="text-[12px] text-fg-3">No calls planned{lead.call_reply_track ? " — this lead already had a real conversation, so it is not called again." : "."}</p>}
        </div>
    );
}
