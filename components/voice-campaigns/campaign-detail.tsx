"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Brain, CalendarClock, CheckCircle2, ChevronDown, ChevronRight, Pause, PhoneCall, PhoneOff, Play, Radio, RefreshCw, Trash2, Upload, Users } from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Modal, StatCard, fmtDate, toast } from "@/components/saas/ui";
import { useCredentials } from "@/lib/saas/integrations";
import { ScheduleEditor, scheduleSummary } from "./schedule-editor";
import type { CallSchedule } from "./schedule-editor";
import { LeadUpload } from "./lead-upload";

const ACCENT = "#A78BFA";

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
type LeadRow = {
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
    voice_stop_reason: string | null;
    call_reply_track: boolean;
    call_reply_tracked_at: string | null;
    call_reply_duration_seconds: number | null;
    next_call_at: string | null;
    calls: CallRow[];
};
type Detail = {
    campaign: { id: string; name: string; status: string; assistantId: string; phoneNumberId: string; createdAt: string; schedule: CallSchedule };
    stats: Record<string, number> | null;
    leads: LeadRow[];
    live: { id: string; call_no: number; status: string }[];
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
const LIVE = ["dialing", "ringing", "in_progress"];
const label = (s: string) => s.replace(/_/g, " ");
const isPlaceholderEmail = (e: string | null) => !e || e.endsWith("@phone.invalid");

export function CampaignDetail({ id, limits, onBack }: { id: string; limits: { max_calls_per_lead: number; max_cadence_days: number }; onBack: () => void }) {
    const [data, setData] = useState<Detail | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const { records: aiCreds, loaded: credsLoaded } = useCredentials();
    const hasAiKey = !!(aiCreds.anthropic || aiCreds.openai);
    const [showUpload, setShowUpload] = useState(false);
    const [editing, setEditing] = useState<CallSchedule | null>(null);
    const [open, setOpen] = useState<string | null>(null);

    const load = useCallback(async () => {
        const res = await fetch(`/api/voice/campaigns/${id}`, { cache: "no-store" });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) return setError(d.error || `Could not load (${res.status})`);
        setError(null);
        setData(d);
    }, [id]);

    useEffect(() => {
        load();
    }, [load]);
    const running = data?.campaign.status === "active" || (data?.live.length ?? 0) > 0;
    useEffect(() => {
        if (!running) return;
        const t = setInterval(load, 5000);
        return () => clearInterval(t);
    }, [running, load]);

    const act = async (key: string, init: RequestInit, ok: string) => {
        setBusy(key);
        try {
            const res = await fetch(`/api/voice/campaigns/${id}`, { headers: { "Content-Type": "application/json" }, ...init });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error || `Failed (${res.status})`);
            toast(ok);
            return d;
        } catch (e) {
            toast("Something went wrong", { description: (e as Error).message, tone: "error" });
            return null;
        } finally {
            setBusy(null);
            load();
        }
    };

    if (error) {
        return (
            <div className="space-y-4">
                <Button variant="ghost" icon={ArrowLeft} onClick={onBack}>All campaigns</Button>
                <EmptyState icon={PhoneOff} title="Could not load the campaign" description={error} />
            </div>
        );
    }
    if (!data) return <p className="py-10 text-center text-[13px]" style={{ color: "var(--text-3)" }}>Loading…</p>;

    const { campaign: c, stats, leads } = data;
    const active = c.status === "active";
    const needsAiKey = credsLoaded && !hasAiKey;
    const s = stats ?? {};

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack}>All campaigns</Button>
                    <div className="mt-2 flex items-center gap-3">
                        <h1 className="text-[22px] font-bold tracking-[-0.02em] text-white">{c.name}</h1>
                        <Badge tone={active ? "green" : c.status === "paused" ? "amber" : "slate"} dot>{active ? "Calling" : c.status}</Badge>
                    </div>
                    <p className="mt-1 text-[12.5px]" style={{ color: "var(--text-3)" }}>{scheduleSummary(c.schedule)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button icon={RefreshCw} variant="ghost" onClick={load} aria-label="Refresh" />
                    <Button icon={CalendarClock} onClick={() => setEditing(c.schedule)}>Edit schedule</Button>
                    <Button icon={Upload} onClick={() => setShowUpload((v) => !v)}>Upload leads</Button>
                    {active ? (
                        <Button icon={Pause} loading={busy === "pause"} onClick={() => act("pause", { method: "PATCH", body: JSON.stringify({ action: "pause" }) }, "Campaign paused — calls already live will finish")}>
                            Pause
                        </Button>
                    ) : leads.length === 0 ? null : needsAiKey ? (
                        <Link href="/dashboard/voice/setup#setup" className="sp-btn sp-btn-primary">
                            <Brain size={15} /> Connect AI key to launch
                        </Link>
                    ) : (
                        // Launch only appears once the campaign has leads
                        <span data-guide="launch" className="inline-flex rounded-xl">
                        <Button
                            variant="success"
                            icon={Play}
                            loading={busy === "launch"}
                            onClick={() => act("launch", { method: "PATCH", body: JSON.stringify({ action: "launch" }) }, "Campaign launched — calls start within a minute during calling hours")}
                        >
                            {c.status === "paused" ? "Resume" : "Launch"}
                        </Button>
                        </span>
                    )}
                </div>
            </div>

            {needsAiKey && !active && (
                <Callout tone="amber" icon={Brain} title="Connect your AI key before launching">
                    After every call an AI reads the transcript and sets the lead stage, sentiment and note. It runs on your own Anthropic or OpenAI key (usually $0.01–0.05 per answered call).{" "}
                    <Link href="/dashboard/voice/setup#setup" className="font-semibold underline">
                        Connect it in Agent studio → Setup
                    </Link>
                    , then come back and press Launch.
                </Callout>
            )}

            <div data-guide="watch" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <StatCard label="Leads" value={s.leads ?? 0} icon={Users} accent={ACCENT} hint={`${s.scheduled ?? 0} calls queued`} />
                <StatCard label="Live now" value={s.live ?? 0} icon={Radio} accent="#2DD4BF" hint={`${s.due_now ?? 0} due now`} />
                <StatCard label="Dialed" value={s.dialed ?? 0} icon={PhoneCall} accent="#60A5FA" hint={`${s.no_answer ?? 0} no answer · ${s.voicemail ?? 0} voicemail`} />
                <StatCard label="Connected" value={s.connected ?? 0} icon={CheckCircle2} accent="#34D399" hint={`${s.failed ?? 0} failed`} />
                <StatCard label="call_reply_track" value={s.reply_tracked ?? 0} icon={CheckCircle2} accent="#F59E0B" hint="Real conversations · never called again" />
                <StatCard label="Positive" value={s.positive ?? 0} icon={CheckCircle2} accent="#F472B6" hint="AI sentiment" />
            </div>

            {(showUpload || !leads.length) && (
                <div data-guide="leads-upload">
                <Card title="Upload leads" description="Each lead gets its call_1…call_N scheduled the moment it is added." icon={Upload} accent={ACCENT}>
                    <LeadUpload
                        campaignId={c.id}
                        assistantId={c.assistantId}
                        active={active}
                        onDone={() => {
                            setShowUpload(false);
                            load();
                            window.dispatchEvent(new Event("sp:server-creds")); // the setup guide re-checks now
                        }}
                    />
                </Card>
                </div>
            )}

            {!active && leads.length > 0 && (
                <div className="glass-inset rounded-xl px-4 py-3 text-[12.5px]" style={{ color: "var(--text-2)" }}>
                    {c.status === "paused" ? "Paused — no new calls are placed." : "Ready: press Launch to start calling."} Calls only go out on the preferred days within calling hours, up to your
                    concurrency limit at a time; the next call starts as soon as a line frees up.
                </div>
            )}

            <div data-guide="watch">
            <Card title={`Leads (${leads.length})`} description="Click a lead to see each call: status, duration, AI sentiment, the 5–6 line note and the recording." icon={Users} accent={ACCENT} bodyClassName="!px-0">
                {leads.length === 0 ? (
                    <p className="px-5 pb-2 text-[12.5px]" style={{ color: "var(--text-3)" }}>No leads yet.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[860px] text-left text-[12.5px]">
                            <thead>
                                <tr style={{ color: "var(--text-3)" }} className="text-[11px] uppercase tracking-[0.06em]">
                                    <th className="px-5 py-2 font-semibold">Lead</th>
                                    <th className="px-3 py-2 font-semibold">Calls</th>
                                    <th className="px-3 py-2 font-semibold">Sentiment</th>
                                    <th className="px-3 py-2 font-semibold">Reply track</th>
                                    <th className="px-3 py-2 font-semibold">Next call</th>
                                </tr>
                            </thead>
                            <tbody>
                                {leads.map((l) => {
                                    const isOpen = open === l.campaign_lead_id;
                                    const name = [l.first_name, l.last_name].filter(Boolean).join(" ") || "—";
                                    return (
                                        <Fragment key={l.campaign_lead_id}>
                                            <tr className="cursor-pointer border-t hover:bg-white/[0.03]" style={{ borderColor: "var(--line)" }} onClick={() => setOpen(isOpen ? null : l.campaign_lead_id)}>
                                                <td className="px-5 py-2.5">
                                                    <div className="flex items-center gap-2">
                                                        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                                        <div className="min-w-0">
                                                            <p className="truncate font-semibold text-white">{name}</p>
                                                            <p className="truncate text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                                                {l.phone}
                                                                {l.company ? ` · ${l.company}` : ""}
                                                            </p>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-3 py-2.5">
                                                    <div className="flex flex-wrap gap-1">
                                                        {l.calls.map((x) => (
                                                            <Badge key={x.call_no} tone={STATUS_TONE[x.status] ?? "slate"} dot={LIVE.includes(x.status)}>
                                                                {x.call_no}: {label(x.status)}
                                                            </Badge>
                                                        ))}
                                                        {!l.calls.length && <span style={{ color: "var(--text-3)" }}>—</span>}
                                                    </div>
                                                </td>
                                                <td className="px-3 py-2.5 capitalize text-white">{l.last_sentiment ? label(l.last_sentiment) : "—"}</td>
                                                <td className="px-3 py-2.5">
                                                    {l.call_reply_track ? (
                                                        <Badge tone="amber">Yes · {Math.round(l.call_reply_duration_seconds ?? 0)}s</Badge>
                                                    ) : (
                                                        <span style={{ color: "var(--text-3)" }}>No</span>
                                                    )}
                                                </td>
                                                <td className="px-3 py-2.5" style={{ color: "var(--text-2)" }}>
                                                    {l.next_call_at ? (!active ? `${fmtDate(l.next_call_at, true)} · after launch` : new Date(l.next_call_at).getTime() <= Date.now() + 15000 ? "now (waiting for a free line / calling hours)" : fmtDate(l.next_call_at, true)) : l.voice_stop_reason ? `stopped (${l.voice_stop_reason})` : l.call_reply_track ? "done (reply tracked)" : "—"}
                                                </td>
                                            </tr>
                                            {isOpen && (
                                                <tr style={{ borderColor: "var(--line)" }}>
                                                    <td colSpan={5} className="px-5 pb-4">
                                                        <LeadCalls lead={l} />
                                                    </td>
                                                </tr>
                                            )}
                                        </Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>
            </div>

            <div className="flex justify-end">
                <Button
                    variant="danger"
                    size="sm"
                    icon={Trash2}
                    loading={busy === "delete"}
                    onClick={async () => {
                        if (!window.confirm(`Delete “${c.name}”? Its queued calls are removed. Call history stays in Call logs.`)) return;
                        const r = await act("delete", { method: "DELETE" }, "Campaign deleted");
                        if (r) onBack();
                    }}
                >
                    Delete campaign
                </Button>
            </div>

            <Modal
                open={!!editing}
                onClose={() => setEditing(null)}
                title="Edit call schedule"
                description="Calls not made yet are re-planned from today. Calls already made are kept."
                width={760}
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                        <Button
                            variant="primary"
                            loading={busy === "schedule"}
                            onClick={async () => {
                                const r = await act("schedule", { method: "PATCH", body: JSON.stringify({ schedule: editing }) }, "Schedule saved");
                                if (r) setEditing(null);
                            }}
                        >
                            Save schedule
                        </Button>
                    </>
                }
            >
                {editing && <ScheduleEditor value={editing} onChange={setEditing} maxCalls={limits.max_calls_per_lead} maxDays={limits.max_cadence_days} />}
            </Modal>
        </div>
    );
}

function LeadCalls({ lead }: { lead: LeadRow }) {
    return (
        <div className="glass-inset space-y-3 rounded-xl p-4">
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-[12px]" style={{ color: "var(--text-2)" }}>
                {!isPlaceholderEmail(lead.email) && <span>Email: {lead.email}</span>}
                <span>First call: {lead.first_call_at ? fmtDate(lead.first_call_at, true) : "—"}</span>
                <span>First connected: {lead.first_connected_at ? fmtDate(lead.first_connected_at, true) : "—"}</span>
                <span>Lead status: {lead.voice_lead_status || "—"}</span>
                <span>CRM: {label(lead.crm_status)}</span>
                {lead.call_reply_track && <span>Reply tracked: {lead.call_reply_tracked_at ? fmtDate(lead.call_reply_tracked_at, true) : "yes"}</span>}
            </div>
            {lead.calls.map((x) => (
                <div key={x.call_no} className="rounded-lg border px-3 py-2.5" style={{ borderColor: "var(--line)" }}>
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="font-bold text-white">call_{x.call_no}</span>
                        <Badge tone={STATUS_TONE[x.status] ?? "slate"} dot={LIVE.includes(x.status)}>{label(x.status)}</Badge>
                        {x.sentiment && <Badge tone="violet">{label(x.sentiment)}</Badge>}
                        {x.call_reply_track && <Badge tone="amber">call_reply_track</Badge>}
                        <span style={{ color: "var(--text-3)" }}>
                            {x.started_at ? fmtDate(x.started_at, true) : `planned ${fmtDate(x.scheduled_for, true)}`}
                            {x.duration_seconds != null ? ` · ${Math.round(Number(x.duration_seconds))}s` : ""}
                        </span>
                    </div>
                    {x.note && <p className="mt-2 whitespace-pre-line text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>{x.note}</p>}
                    {x.error && <p className="mt-1 text-[12px]" style={{ color: "#FCA5A5" }}>{x.error}</p>}
                    {x.call_id && (x.recording_url || x.status === "completed") && <audio controls preload="none" src={`/api/voice/recordings/${x.call_id}`} className="mt-2 h-9 w-full max-w-md" />}
                </div>
            ))}
            {!lead.calls.length && (
                <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
                    No calls planned{lead.call_reply_track ? " — this lead already had a real call (call_reply_track), so it is not called again." : "."}
                </p>
            )}
        </div>
    );
}
