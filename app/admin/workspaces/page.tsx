"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, LogIn, RefreshCw, Search } from "lucide-react";
import { Badge, Button, EmptyState, Input, PageHeader, Select, fmtDate } from "@/components/saas/ui";
import { ACCENT, LinkBtn, Loading, Row, Table, enterWorkspace, useAdminData } from "@/components/admin/portal/kit";
import type { Overview, WsRow } from "@/components/admin/portal/types";

const FILTERS: { value: string; label: string; test: (w: WsRow) => boolean }[] = [
    { value: "all", label: "All workspaces", test: () => true },
    { value: "calling", label: "Calling on", test: (w) => !!w.voice?.enabled && !w.voice.paused },
    { value: "paused", label: "Calling paused", test: (w) => !!w.voice?.paused },
    { value: "voice", label: "Uses voice (agents)", test: (w) => w.agents > 0 },
    { value: "email", label: "Uses email (inboxes)", test: (w) => w.inboxes > 0 },
    { value: "tickets", label: "Open tickets", test: (w) => w.open_tickets > 0 },
    { value: "nokeys", label: "No API keys yet", test: (w) => w.credentials.length === 0 },
];

/** Every client workspace with its voice + email footprint. */
export default function WorkspacesPage() {
    const router = useRouter();
    const { data, error, loading, reload } = useAdminData<Overview>("/api/admin/overview");
    const [q, setQ] = useState("");
    const [filter, setFilter] = useState("all");
    if (error) return <EmptyState icon={Building2} title="Could not load workspaces" description={error} />;
    if (!data) return <Loading />;
    const needle = q.trim().toLowerCase();
    const test = FILTERS.find((f) => f.value === filter)?.test ?? (() => true);
    const list = data.workspaces.filter((w) => test(w) && (!needle || [w.name, w.id, w.owner_email ?? ""].some((x) => x.toLowerCase().includes(needle))));

    return (
        <div className="space-y-5">
            <PageHeader icon={Building2} accent={ACCENT} eyebrow="Developer portal" title="Workspaces" description="Click a workspace for its voice, email, support and members, and to fix things for the client." actions={<Button variant="secondary" icon={RefreshCw} loading={loading} onClick={reload}>Refresh</Button>} />
            <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-full sm:w-80">
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-3)" }} />
                    <Input className="!pl-8" value={q} placeholder="Search name, owner e-mail or id…" onChange={(e) => setQ(e.target.value)} />
                </div>
                <Select className="!w-[220px]" value={filter} onChange={(e) => setFilter(e.target.value)} options={FILTERS.map((f) => ({ value: f.value, label: f.label }))} />
                <span className="text-[12px]" style={{ color: "var(--text-3)" }}>{list.length} of {data.workspaces.length}</span>
            </div>
            <Table info={{
                Workspace: "The client account, its plan and the day it was created.",
                Owner: "The login that owns the workspace, and how many people belong to it.",
                Voice: "Whether voice calling is on, how many calls can run at once, and how many agents and campaigns it has.",
                Calls: "Voice calls ever made, in the last 24 hours, and in progress now.",
                Email: "Mailboxes connected for email outreach.",
                Support: "Their tickets that are not resolved.",
                Keys: "Outside services they saved their own API key for.",
            }} head={["Workspace", "Owner", "Voice", "Calls", "Email", "Support", "Keys", ""]} min={980} empty="No workspace matches." resetKey={`${needle}|${filter}`}>
                {list.map((w) => (
                    <Row
                        key={w.id}
                        onClick={() => router.push(`/admin/workspaces/${w.id}`)}
                        cells={[
                            <span key="n">
                                <span className="font-medium text-fg">{w.name}</span> {w.is_mine && <Badge tone="violet" className="ml-1">you</Badge>}
                                <span className="block font-mono text-[10.5px]" style={{ color: "var(--text-3)" }}>{w.plan} · {fmtDate(w.created_at)}</span>
                            </span>,
                            <span key="o">{w.owner_email ?? "—"}<span className="block text-[11px]" style={{ color: "var(--text-3)" }}>{w.members} member{w.members === 1 ? "" : "s"}</span></span>,
                            <span key="v">
                                {!w.voice ? "—" : w.voice.paused ? <Badge tone="amber">paused</Badge> : w.voice.enabled ? <Badge tone="green">on · {w.voice.max_concurrent} lines</Badge> : <Badge tone="slate">off</Badge>}
                                <span className="block text-[11px]" style={{ color: "var(--text-3)" }}>{w.agents} agents · {w.campaigns} campaigns</span>
                            </span>,
                            <span key="c" className="tabular-nums">{w.calls}<span className="block text-[11px]" style={{ color: "var(--text-3)" }}>{w.calls_24h} today · {w.live?.active_calls ?? 0} live</span></span>,
                            w.inboxes ? <Badge key="e" tone="blue">{w.inboxes} inbox{w.inboxes === 1 ? "" : "es"}</Badge> : <span key="e" style={{ color: "var(--text-3)" }}>—</span>,
                            w.open_tickets ? <Badge key="t" tone="amber">{w.open_tickets} open</Badge> : <span key="t" style={{ color: "var(--text-3)" }}>—</span>,
                            w.credentials.length ? <span key="k">{w.credentials.map((c) => <Badge key={c} tone="green" className="mb-1 mr-1 capitalize">{c}</Badge>)}</span> : <span key="k" style={{ color: "var(--text-3)" }}>none</span>,
                            !w.is_mine ? (
                                <LinkBtn key="x" title="Open the app as this client. What you change applies to them." onClick={() => enterWorkspace(w)}>
                                    <LogIn size={11} className="mr-1 inline" />Enter
                                </LinkBtn>
                            ) : null,
                        ]}
                    />
                ))}
            </Table>
        </div>
    );
}
