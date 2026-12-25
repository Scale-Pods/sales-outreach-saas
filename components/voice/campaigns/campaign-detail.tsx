"use client";

import { confirmDialog } from "@/components/platform/dialogs";
import { pollWhileVisible } from "@/lib/platform/poll-while-visible";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Brain, CalendarClock, CheckCircle2, Pause, PhoneCall, PhoneOff, Play, Radio, RefreshCw, Trash2, Upload, Users } from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Modal, StatCard, toast } from "@/components/saas/ui";
import { useCredentials } from "@/lib/saas/integrations";
import { ScheduleEditor, scheduleSummary } from "./schedule-editor";
import type { CallSchedule } from "./schedule-editor";
import { LeadUpload } from "./lead-upload";
import { InboundCard, type InboundChoice } from "./inbound-agent";
import { SheetSync } from "./sheet-sync";
import { CampaignLeads, EMPTY_FILTERS, STATUS_TONE, type LeadFilters, type LeadRow } from "./campaign-leads";
import { useDateRange } from "@/components/ui/date-range-picker";

export { STATUS_TONE };

const ACCENT = "#8B5CF6";

type Detail = {
    campaign: { id: string; name: string; status: string; assistantId: string; phoneNumberId: string; inbound: InboundChoice | null; createdAt: string; schedule: CallSchedule };
    stats: Record<string, number> | null;
    leads: LeadRow[];
    /** leads that match the filters / every lead in the campaign */
    matching: number;
    total: number;
    live: { id: string; call_no: number; status: string }[];
};

export function CampaignDetail({ id, limits, inboundAgents, onBack }: { id: string; inboundAgents: { id: string; name: string }[]; limits: { max_calls_per_lead: number; max_cadence_days: number }; onBack: () => void }) {
    const [data, setData] = useState<Detail | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const { records: aiCreds, loaded: credsLoaded } = useCredentials();
    const hasAiKey = !!(aiCreds.anthropic || aiCreds.openai);
    const [showUpload, setShowUpload] = useState(false);
    // "Add leads from the sheet" in the Google Sheet card: make sure the upload area is there, then run it
    useEffect(() => {
        const on = (e: Event) => {
            if ((e as CustomEvent).detail?.again) return;
            if (!document.getElementById("sp-lead-upload")) {
                setShowUpload(true);
                setTimeout(() => window.dispatchEvent(new CustomEvent("sp:import-sheet", { detail: { again: true } })), 1000);
            }
        };
        window.addEventListener("sp:import-sheet", on);
        return () => window.removeEventListener("sp:import-sheet", on);
    }, []);
    const [editing, setEditing] = useState<CallSchedule | null>(null);
    const [filters, setFilters] = useState<LeadFilters>(EMPTY_FILTERS);
    const [search, setSearch] = useState("");
    useEffect(() => {
        const t = setTimeout(() => setSearch(filters.q.trim()), 300);
        return () => clearTimeout(t);
    }, [filters.q]);
    const { query: dates } = useDateRange();
    const params = new URLSearchParams({ page: String(filters.page) });
    if (search) params.set("q", search);
    if (filters.outcome) params.set("outcome", filters.outcome);
    if (filters.sentiment) params.set("sentiment", filters.sentiment);
    if (filters.contacted) params.set("contacted", filters.contacted);
    const query = `${params}&${dates}`;
    // a different period starts again at page 1
    useEffect(() => setFilters((f) => (f.page ? { ...f, page: 0 } : f)), [dates]);
    const [stale, setStale] = useState(false);
    useEffect(() => setStale(true), [query]);
    // only the newest request may update the screen
    const latest = useRef(0);

    const load = useCallback(async () => {
        const ticket = ++latest.current;
        const res = await fetch(`/api/voice/campaigns/${id}?${query}`, { cache: "no-store" });
        const d = await res.json().catch(() => ({}));
        if (ticket !== latest.current) return;
        setStale(false);
        if (!res.ok) return setError(d.error || `Could not load (${res.status})`);
        setError(null);
        setData(d);
    }, [id, query]);

    useEffect(() => {
        load();
    }, [load]);
    const running = data?.campaign.status === "active" || (data?.live.length ?? 0) > 0;
    useEffect(() => {
        if (!running) return;
        return pollWhileVisible(load, 5000);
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
    const total = data.total ?? leads.length;
    const s = stats ?? {};

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack}>All campaigns</Button>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <h1 className="min-w-0 break-words text-[22px] font-bold tracking-[-0.02em] text-fg">{c.name}</h1>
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
                    ) : total === 0 ? null : needsAiKey ? (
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
                <StatCard label="Dialed" value={s.dialed ?? 0} icon={PhoneCall} accent="#3B82F6" hint={`${s.no_answer ?? 0} no answer · ${s.voicemail ?? 0} voicemail`} />
                <StatCard label="Connected" value={s.connected ?? 0} icon={CheckCircle2} accent="#10B981" hint={`${s.failed ?? 0} failed`} />
                <StatCard label="Real conversations" value={s.reply_tracked ?? 0} icon={CheckCircle2} accent="#F59E0B" hint="Contacted · never called again" />
                <StatCard label="Positive" value={s.positive ?? 0} icon={CheckCircle2} accent="#DB2777" hint="AI sentiment" />
            </div>

            {(showUpload || !total) && (
                <div id="sp-lead-upload">
                <Card title="Upload leads" description="Each lead gets its call_1…call_N scheduled the moment it is added." icon={Upload} accent={ACCENT}>
                    <LeadUpload
                        campaignId={c.id}
                        assistantId={c.assistantId}
                        active={active}
                        onDone={(r) => {
                            // nothing new was added (duplicates / skipped rows): keep the panel open so the reason stays on screen
                            if (!r.added) return void load();
                            setShowUpload(false);
                            load();
                            // the new leads are in the list further down: bring it into view once the page has settled
                            const toList = () => document.getElementById("sp-leads-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
                            setTimeout(toList, 700);
                            setTimeout(toList, 2200); // again once the list has loaded and the page has settled
                            setTimeout(() => window.dispatchEvent(new Event("sp:server-creds")), 2500); // and once more for the guide
                            window.dispatchEvent(new Event("sp:server-creds")); // the setup guide re-checks now
                        }}
                    />
                </Card>
                </div>
            )}

            {!active && total > 0 && (
                <div className="glass-inset rounded-xl px-4 py-3 text-[12.5px]" style={{ color: "var(--text-2)" }}>
                    {c.status === "paused" ? "Paused — no new calls are placed." : "Ready: press Launch to start calling."} Calls only go out on the preferred days within calling hours, up to your
                    concurrency limit at a time; the next call starts as soon as a line frees up.
                </div>
            )}

            <SheetSync campaignId={c.id} />

            <InboundCard campaignId={c.id} saved={c.inbound} agents={inboundAgents} onSaved={load} />

            <div id="sp-leads-list" className="scroll-mt-20" data-guide="watch">
                <CampaignLeads leads={leads} matching={data.matching} total={total} active={active} filters={filters} onFilters={setFilters} loading={stale} campaignId={c.id} onChanged={load} />
            </div>

            <div className="flex justify-end">
                <Button
                    variant="danger"
                    size="sm"
                    icon={Trash2}
                    loading={busy === "delete"}
                    onClick={async () => {
                        if (!(await confirmDialog({ title: `Delete “${c.name}”?`, description: "Its queued calls are removed. Call history stays in Call logs.", confirmLabel: "Delete campaign", danger: true }))) return;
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
