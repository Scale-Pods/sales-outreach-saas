"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, ListChecks, RefreshCw, Search } from "lucide-react";
import { Badge, Button, EmptyState, Input, Page, PageHeader, Select, fmtDate } from "@/components/saas/ui";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { AutomationRuns } from "@/components/voice/campaigns/automation-runs";

const ACCENT = "#8B5CF6";
type Call = {
    call_id: string;
    campaign_id: string | null;
    campaign_name: string | null;
    lead_name: string | null;
    phone: string | null;
    lead_company: string | null;
    call_no: number | null;
    source: string;
    agent_name: string | null;
    status: string | null;
    outcome_status: string | null;
    attempt_outcome: string | null;
    ended_reason: string | null;
    started_at: string | null;
    duration_seconds: number | null;
    cost_usd: number | null;
    sentiment: string | null;
    lead_status: string | null;
    is_positive: boolean | null;
    interest_score: number | null;
    note: string | null;
    next_action: string | null;
    appointment_time: string | null;
    summary: string | null;
    transcript: string | null;
    has_recording: boolean;
    call_reply_track: boolean | null;
    analysis_status: string;
};
type Resp = { calls: Call[]; campaigns: { id: string; name: string }[]; agents: { id: string; name: string; vapi_assistant_id: string }[]; hasMore: boolean };

const SENT_TONE: Record<string, "green" | "amber" | "red" | "slate" | "violet" | "blue"> = {
    positive: "green", curious: "green", neutral: "slate", hesitant: "amber", negative: "red", angry: "red", dnd: "red",
    voicemail: "blue", gatekeeper: "amber", ai_screener: "violet", no_answer: "slate",
};
const label = (s: string | null) => (s ? s.replace(/_/g, " ") : "—");
const outcome = (c: Call) => c.attempt_outcome || c.outcome_status || (c.status && c.status !== "ended" ? c.status : null);

/** Every call placed by campaigns (and test calls) in this workspace, from Supabase. */
export default function VoiceCallLogsPage() {
    const { query } = useDateRange();
    const [f, setF] = useState({ campaign: "", agent: "", sentiment: "", outcome: "", source: "", replyTrack: "", q: "" });
    const [data, setData] = useState<Resp | null>(null);
    const [offset, setOffset] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [open, setOpen] = useState<string | null>(null);

    useEffect(() => {
        const p = new URLSearchParams(window.location.search);
        setF((x) => ({ ...x, campaign: p.get("campaign") ?? "", source: p.get("source") ?? "" }));
    }, []);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const qs = new URLSearchParams();
            for (const k of ["campaign", "agent", "sentiment", "outcome", "source", "replyTrack", "q"] as const) if (f[k]) qs.set(k, f[k]);
            qs.set("offset", String(offset));
            const res = await fetch(`/api/voice/calls?${qs}&${query}`, { cache: "no-store" });
            const d = await res.json();
            if (!res.ok) throw new Error(d.error || "Could not load calls");
            setData(d);
            setError(null);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setLoading(false);
        }
    }, [f, offset, query]);
    useEffect(() => setOffset(0), [query]);
    useEffect(() => {
        const t = setTimeout(load, 250);
        return () => clearTimeout(t);
    }, [load]);
    const set = (p: Partial<typeof f>) => {
        setF((x) => ({ ...x, ...p }));
        setOffset(0);
    };

    return (
        <Page>
            <PageHeader
                icon={ListChecks}
                accent={ACCENT}
                eyebrow="Voice · Call logs"
                title="Call logs"
                description="Every call your agents made — campaign calls and test calls — with outcome, AI sentiment, the call note and the recording."
                actions={
                    <>
                        <DateRangePicker />
                        <Button variant="secondary" icon={RefreshCw} loading={loading} onClick={load}>
                            Refresh
                        </Button>
                    </>
                }
            />

            <div className="glass grid gap-2 rounded-2xl p-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="relative sm:col-span-2">
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-3)" }} />
                    <Input className="!pl-8" value={f.q} placeholder="Name, phone, company, note…" onChange={(e) => set({ q: e.target.value })} />
                </div>
                <Select value={f.campaign} onChange={(e) => set({ campaign: e.target.value })} options={[{ value: "", label: "All campaigns" }, { value: "none", label: "Test calls (no campaign)" }, ...(data?.campaigns ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
                <Select value={f.agent} onChange={(e) => set({ agent: e.target.value })} options={[{ value: "", label: "All agents" }, ...(data?.agents ?? []).map((a) => ({ value: a.vapi_assistant_id, label: a.name }))]} />
                <Select
                    value={f.outcome}
                    onChange={(e) => set({ outcome: e.target.value })}
                    options={[{ value: "", label: "Any outcome" }, { value: "connected", label: "Connected (real conversation)" }, { value: "no_answer", label: "No answer" }, { value: "voicemail", label: "Voicemail" }, { value: "busy", label: "Busy" }, { value: "failed", label: "Failed" }]}
                />
                <Select value={f.sentiment} onChange={(e) => set({ sentiment: e.target.value })} options={[{ value: "", label: "Any sentiment" }, ...Object.keys(SENT_TONE).map((s) => ({ value: s, label: label(s) }))]} />
                <Select value={f.replyTrack} onChange={(e) => set({ replyTrack: e.target.value })} options={[{ value: "", label: "All calls" }, { value: "1", label: "Real conversations only" }]} />
            </div>

            {error ? (
                <EmptyState icon={ListChecks} title="Could not load call logs" description={error} />
            ) : data && data.calls.length === 0 ? (
                <EmptyState icon={ListChecks} title="No calls in this period" description="Pick a longer date range above. New calls appear here as soon as a campaign or a test call places them." />
            ) : (
                <div className="glass overflow-hidden rounded-2xl" data-guide="results">
                    <div className="hidden overflow-x-auto xl:block">
                    <table className="w-full min-w-[900px] text-left text-[12.5px]">
                        <thead>
                            <tr className="text-[11px] " style={{ color: "var(--text-3)" }}>
                                <th className="px-4 py-3 font-semibold">When</th>
                                <th className="px-4 py-3 font-semibold">Lead</th>
                                <th className="px-4 py-3 font-semibold">Campaign · call</th>
                                <th className="px-4 py-3 font-semibold">Agent</th>
                                <th className="px-4 py-3 font-semibold">Outcome</th>
                                <th className="px-4 py-3 font-semibold">Sentiment</th>
                                <th className="px-4 py-3 font-semibold">Duration</th>
                                <th className="px-4 py-3" />
                            </tr>
                        </thead>
                        <tbody>
                            {(data?.calls ?? []).map((c) => {
                                const isOpen = open === c.call_id;
                                return [
                                    <tr key={c.call_id} className="cursor-pointer border-t transition-colors hover:bg-tint/[0.03]" style={{ borderColor: "var(--line)" }} onClick={() => setOpen(isOpen ? null : c.call_id)}>
                                        <td className="whitespace-nowrap px-4 py-3" style={{ color: "var(--text-2)" }}>{c.started_at ? fmtDate(c.started_at, true) : "—"}</td>
                                        <td className="px-4 py-3">
                                            <p className="font-medium text-fg">{c.lead_name || "—"}</p>
                                            <p className="font-mono text-[11.5px]" style={{ color: "var(--text-3)" }}>{c.phone}{c.lead_company ? ` · ${c.lead_company}` : ""}</p>
                                        </td>
                                        <td className="px-4 py-3" style={{ color: "var(--text-2)" }}>
                                            {c.campaign_name ? `${c.campaign_name} · call_${c.call_no ?? "?"}` : <Badge tone="slate">{c.source === "test" ? "Test call" : c.source}</Badge>}
                                        </td>
                                        <td className="px-4 py-3" style={{ color: "var(--text-2)" }}>{c.agent_name || "—"}</td>
                                        <td className="px-4 py-3">
                                            <Badge tone={outcome(c) === "completed" ? "green" : outcome(c) === "failed" ? "red" : "slate"}>{label(outcome(c))}</Badge>
                                            {c.call_reply_track && <Badge tone="amber" className="ml-1">contacted</Badge>}
                                        </td>
                                        <td className="px-4 py-3">{c.sentiment ? <Badge tone={SENT_TONE[c.sentiment] ?? "violet"}>{label(c.sentiment)}</Badge> : c.analysis_status === "pending" && c.status === "ended" ? <span style={{ color: "var(--text-3)" }}>analysing…</span> : "—"}</td>
                                        <td className="px-4 py-3 tabular-nums" style={{ color: "var(--text-2)" }}>{c.duration_seconds != null ? `${Math.round(Number(c.duration_seconds))}s` : "—"}</td>
                                        <td className="px-4 py-3 text-right" style={{ color: "var(--text-3)" }}>{isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</td>
                                    </tr>,
                                    isOpen && (
                                        <tr key={`${c.call_id}-d`} className="border-t" style={{ borderColor: "var(--line)" }}>
                                            <td colSpan={8} className="px-4 pb-4 pt-2">
                                                <CallDetail c={c} />
                                            </td>
                                        </tr>
                                    ),
                                ];
                            })}
                        </tbody>
                    </table>
                    </div>
                    <ul className="divide-y divide-line xl:hidden">
                        {(data?.calls ?? []).map((c) => {
                            const isOpen = open === c.call_id;
                            return (
                                <li key={c.call_id}>
                                    <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.call_id)} className="block w-full space-y-2 px-4 py-3 text-left">
                                        <span className="flex items-start justify-between gap-2">
                                            <span className="min-w-0">
                                                <span className="block truncate text-[13px] font-semibold text-fg">{c.lead_name || "—"}</span>
                                                <span className="block truncate text-[11.5px] text-fg-3">{[c.phone, c.lead_company].filter(Boolean).join(" · ")}</span>
                                            </span>
                                            {isOpen ? <ChevronUp size={15} className="shrink-0 text-fg-3" /> : <ChevronDown size={15} className="shrink-0 text-fg-3" />}
                                        </span>
                                        <span className="flex flex-wrap items-center gap-1.5">
                                            <Badge tone={outcome(c) === "completed" ? "green" : outcome(c) === "failed" ? "red" : "slate"}>{label(outcome(c))}</Badge>
                                            {c.sentiment && <Badge tone={SENT_TONE[c.sentiment] ?? "violet"}>{label(c.sentiment)}</Badge>}
                                            {c.call_reply_track && <Badge tone="amber">contacted</Badge>}
                                        </span>
                                        <span className="block text-[11.5px] text-fg-3">
                                            {c.started_at ? fmtDate(c.started_at, true) : "—"}
                                            {c.duration_seconds != null ? ` · ${Math.round(Number(c.duration_seconds))}s` : ""}
                                            {c.campaign_name ? ` · ${c.campaign_name}` : ""}
                                        </span>
                                    </button>
                                    {isOpen && (
                                        <div className="px-4 pb-4">
                                            <CallDetail c={c} />
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                    {data && (offset > 0 || data.hasMore) && (
                        <div className="flex justify-end gap-2 border-t px-4 py-3" style={{ borderColor: "var(--line)" }}>
                            <Button size="sm" variant="ghost" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - 50))}>
                                Newer
                            </Button>
                            <Button size="sm" variant="ghost" disabled={!data.hasMore} onClick={() => setOffset((o) => o + 50)}>
                                Older
                            </Button>
                        </div>
                    )}
                </div>
            )}
            <AutomationRuns />
        </Page>
    );
}

function CallDetail({ c }: { c: Call }) {
    return (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                                                    <div className="space-y-2">
                                                        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px]" style={{ color: "var(--text-2)" }}>
                                                            <span>Lead status: {c.lead_status || "—"}</span>
                                                            <span>Interest: {c.interest_score ?? "—"}</span>
                                                            <span>Ended: {label(c.ended_reason)}</span>
                                                            {c.cost_usd != null && <span>Cost: ${Number(c.cost_usd).toFixed(3)}</span>}
                                                            {c.appointment_time && <span>Appointment: {c.appointment_time}</span>}
                                                        </div>
                                                        {c.note && <p className="whitespace-pre-line text-[13px] leading-relaxed text-fg">{c.note}</p>}
                                                        {c.next_action && <p className="text-[12.5px]" style={{ color: "var(--text-2)" }}>Next: {c.next_action}</p>}
                                                        {(c.has_recording || c.status === "ended") && <audio controls preload="none" src={`/api/voice/recordings/${c.call_id}`} className="h-9 w-full max-w-md" />}
                                                    </div>
                                                    <pre className="glass-inset max-h-72 overflow-auto whitespace-pre-wrap rounded-xl p-3 text-[12px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                                                        {c.transcript || c.summary || "No transcript."}
                                                    </pre>
                                                </div>
    );
}
