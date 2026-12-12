"use client";

import { Activity, PhoneCall } from "lucide-react";
import { Badge, StatCard, fmtDate } from "@/components/saas/ui";
import type { HealthState, VoiceHealth } from "@/lib/voice/engine/health";
import { Row, Table } from "./kit";

const STATE: Record<HealthState, { label: string; tone: "red" | "amber" | "green" | "slate" }> = {
    stuck: { label: "Stuck", tone: "red" },
    failing: { label: "Calls rejected", tone: "red" },
    attention: { label: "Needs a look", tone: "amber" },
    working: { label: "Working", tone: "green" },
    idle: { label: "Idle", tone: "slate" },
};

/** Per workspace: is the scheduler placing calls, how many lines are in use, and what is broken. */
export function SchedulerHealth({ health, onOpen }: { health: VoiceHealth; onOpen: (workspaceId: string) => void }) {
    const { engine, workspaces } = health;
    const broken = workspaces.filter((w) => w.state === "stuck" || w.state === "failing").length;
    return (
        <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                <StatCard label="Scheduler" value={engine.ok ? "Running" : "Not running"} icon={Activity} hint={engine.lastBeat ? `Last heartbeat ${fmtDate(engine.lastBeat, true)}` : "No heartbeat yet"} />
                <StatCard label="Lines in use" value={workspaces.reduce((n, w) => n + w.lines.active, 0)} icon={PhoneCall} hint="Across all workspaces" />
                <StatCard label="Stuck or rejected" value={broken} icon={Activity} hint={broken ? "Developers are e-mailed" : "Nothing broken"} />
            </div>
            <Table head={["Workspace", "State", "Lines in use", "Waiting / due", "Calls (24 h)", "Campaigns", "What is wrong"]} min={1100} empty="No workspace has calling switched on yet.">
                {workspaces.map((w) => (
                    <Row
                        key={w.workspaceId}
                        onClick={() => onOpen(w.workspaceId)}
                        cells={[
                            <span key="w" className="text-fg">{w.workspace}</span>,
                            <span key="s" className="flex flex-wrap gap-1">
                                <Badge tone={STATE[w.state].tone} dot>{STATE[w.state].label}</Badge>
                                {w.paused && <Badge tone="amber">Paused</Badge>}
                                {!w.enabled && <Badge tone="slate">Calling off</Badge>}
                            </span>,
                            <span key="l" className="tabular-nums">{w.lines.active} / {w.lines.max}</span>,
                            <span key="q" className="tabular-nums">{w.waiting} / {w.due}</span>,
                            w.callsToday,
                            w.campaigns.length ? (
                                <span key="c">
                                    {w.campaigns.map((c) => (
                                        <span key={c.id} className="block">
                                            {c.name}: {c.live} live, {c.waiting} waiting
                                        </span>
                                    ))}
                                </span>
                            ) : (
                                "—"
                            ),
                            w.issues.length ? (
                                <span key="i">
                                    {w.issues.map((i) => (
                                        <span key={i.code} className="block text-danger">{i.message}</span>
                                    ))}
                                </span>
                            ) : (
                                "—"
                            ),
                        ]}
                    />
                ))}
            </Table>
        </div>
    );
}
