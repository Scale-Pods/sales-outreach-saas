"use client";

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, AlertTriangle, Phone, PhoneCall, RefreshCw, Timer, Zap } from "lucide-react";
import { Badge, Button, EmptyState, PageHeader, StatCard, Tabs, fmtDate } from "@/components/saas/ui";
import { SchedulerHealth } from "@/components/admin/portal/scheduler-health";
import type { VoiceHealth } from "@/lib/voice/engine/health";
import { Err, LinkBtn, Loading, Mono, Row, STATUS_TONE, Table, runAction, useAdminData } from "@/components/admin/portal/kit";

type VoiceOps = {
    health: VoiceHealth;
    queue: { scheduled: number; due: number; live: number };
    lastActivity: string | null;
    calls: any[];
    failed: any[];
    runErrors: any[];
};

/** Voice across every workspace: the call queue, recent calls, failures and the engine. */
export default function VoiceOpsPage() {
    const router = useRouter();
    const { query } = useDateRange();
    const { data, error, loading, reload } = useAdminData<VoiceOps>(`/api/admin/voice?${query}`);
    const [tab, setTab] = useState<"health" | "calls" | "failed" | "errors">("health");
    const [ticking, setTicking] = useState(false);
    if (error) return <EmptyState icon={Phone} title="Could not load voice operations" description={error} />;
    if (!data) return <Loading />;
    const open = (ws?: string | null, t = "voice") => ws && router.push(`/admin/workspaces/${ws}?tab=${t}`);
    const tick = async () => {
        setTicking(true);
        if (await runAction("/api/admin/voice", {}, "Engine pass finished")) reload();
        setTicking(false);
    };
    const retry = async (a: any) => {
        if (await runAction(`/api/admin/workspaces/${a.workspace_id}/actions`, { action: "retry_attempt", attemptId: a.id })) reload();
    };
    const stale = !data.lastActivity || Date.now() - new Date(data.lastActivity).getTime() > 6 * 3600_000;

    return (
        <div className="space-y-5">
            <PageHeader
                icon={Phone}
                accent="#8B5CF6"
                eyebrow="Developer portal · Voice"
                title="Voice operations"
                description="The live call queue, every recent call and every failure across all workspaces. Click a row to open its workspace."
                actions={
                    <div className="flex flex-wrap gap-2">
                        <DateRangePicker />
                        <Button variant="secondary" icon={Zap} loading={ticking} onClick={tick}>Run engine now</Button>
                        <Button variant="secondary" icon={RefreshCw} loading={loading} onClick={reload}>Refresh</Button>
                    </div>
                }
            />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Live calls" value={data.queue.live} icon={PhoneCall} accent="#8B5CF6" hint="Dialling, ringing or talking" />
                <StatCard label="Due now" value={data.queue.due} icon={Timer} accent="#F59E0B" hint={`${data.queue.scheduled} scheduled in total`} />
                <StatCard label="Failed calls" value={data.failed.length} icon={AlertTriangle} accent="#EF4444" hint="In the selected period (max 100)" />
                <StatCard label="Engine activity" value={data.lastActivity ? fmtDate(data.lastActivity, true) : "—"} icon={Activity} accent={stale ? "#EF4444" : "#10B981"} hint={stale ? "Nothing logged for 6h+: check the worker / cron" : "Last automation run logged"} />
            </div>
            <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                    { value: "health", label: "Scheduler health", icon: Zap, badge: data.health.workspaces.filter((w) => w.issues.length).length || undefined },
                    { value: "calls", label: "Recent calls", icon: Phone, badge: data.calls.length },
                    { value: "failed", label: "Failed calls", icon: AlertTriangle, badge: data.failed.length || undefined },
                    { value: "errors", label: "Engine errors", icon: Activity, badge: data.runErrors.length || undefined },
                ]}
            />
            {tab === "health" && <SchedulerHealth health={data.health} onOpen={open} />}
            {tab === "calls" && (
                <Table head={["When", "Workspace", "Lead", "Agent / campaign", "Outcome", "Sentiment", "Analysis", "Length"]} min={1000} empty="No calls yet.">
                    {data.calls.map((c) => (
                        <Row
                            key={c.call_id}
                            onClick={() => open(c.workspace_id)}
                            cells={[
                                c.started_at ? fmtDate(c.started_at, true) : "—",
                                <span key="w" className="text-fg">{c.workspace}</span>,
                                `${c.lead_name ?? "—"} ${c.phone ?? ""}`,
                                <span key="a">{c.agent_name ?? "—"}<span className="block text-[11px]" style={{ color: "var(--text-3)" }}>{c.campaign_name ? `${c.campaign_name} · call_${c.call_no}` : c.source}</span></span>,
                                c.attempt_outcome ?? c.ended_reason ?? c.status,
                                c.sentiment ?? "—",
                                <Badge key="s" tone={STATUS_TONE[c.analysis_status] ?? "slate"}>{c.analysis_status ?? "—"}</Badge>,
                                c.duration_seconds != null ? `${Math.round(Number(c.duration_seconds))}s` : "—",
                            ]}
                        />
                    ))}
                </Table>
            )}
            {tab === "failed" && (
                <Table head={["Updated", "Workspace", "Call", "Tries", "Error", ""]} empty="No failed calls.">
                    {data.failed.map((a) => (
                        <Row key={a.id} onClick={() => open(a.workspace_id)} cells={[fmtDate(a.updated_at, true), <span key="w" className="text-fg">{a.workspace}</span>, `call_${a.call_no}`, a.attempts, <Err key="e" v={a.error} />, <LinkBtn key="x" onClick={() => retry(a)}>Retry now</LinkBtn>]} />
                    ))}
                </Table>
            )}
            {tab === "errors" && (
                <Table head={["When", "Workspace", "Workflow", "Event", "Summary", "Call"]} empty="No engine errors logged.">
                    {data.runErrors.map((r, i) => (
                        <Row key={i} onClick={() => open(r.workspace_id)} cells={[fmtDate(r.created_at, true), <span key="w" className="text-fg">{r.workspace}</span>, r.workflow, r.event, <Err key="e" v={r.summary} />, <Mono key="c" v={r.call_id} />]} />
                    ))}
                </Table>
            )}
        </div>
    );
}
