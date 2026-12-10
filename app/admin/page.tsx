"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Building2, LayoutDashboard, LifeBuoy, Mail, Phone, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { Badge, Button, Card, EmptyState, PageHeader, StatCard, fmtDate } from "@/components/saas/ui";
import { ACCENT, Loading, useAdminData } from "@/components/admin/portal/kit";
import type { Overview } from "@/components/admin/portal/types";

/** Developer portal home: the health of every workspace, voice and email, at a glance. */
export default function PortalOverview() {
    const router = useRouter();
    const { data, error, loading, reload } = useAdminData<Overview>("/api/admin/overview");
    if (error) return <EmptyState icon={ShieldCheck} title="Could not load the portal" description={error} />;
    if (!data) return <Loading />;
    const t = data.totals;
    const needTickets = data.workspaces.filter((w) => w.open_tickets > 0).sort((a, b) => b.open_tickets - a.open_tickets).slice(0, 8);

    return (
        <div className="space-y-6">
            <PageHeader
                icon={LayoutDashboard}
                accent={ACCENT}
                eyebrow="Developer portal"
                title="Platform overview"
                description="Every client workspace across voice and email. Open a workspace to see its data, fix problems, or enter it as the client."
                actions={<Button variant="secondary" icon={RefreshCw} loading={loading} onClick={reload}>Refresh</Button>}
            />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
                <StatCard label="Workspaces" value={t.workspaces} icon={Building2} accent={ACCENT} hint={`${t.users} logins`} />
                <StatCard label="Live calls" value={t.active_calls} icon={Phone} accent="#A78BFA" hint={`${t.calls_24h} calls in 24h`} />
                <StatCard label="Voice agents" value={t.agents} icon={Phone} accent="#C4B5FD" hint={`${t.campaigns} campaigns · ${t.leads} leads`} />
                <StatCard label="Email inboxes" value={t.inboxes ?? 0} icon={Mail} accent="#60A5FA" hint={`${t.emails_24h ?? 0} e-mails sent in 24h`} />
                <StatCard label="Open tickets" value={t.open_tickets ?? 0} icon={LifeBuoy} accent="#F59E0B" hint={`${t.urgent_tickets ?? 0} high / urgent`} />
                <StatCard label="Problems" value={data.problems.length} icon={AlertTriangle} accent="#F87171" hint="Calls, deploys, crawls, inboxes" />
            </div>

            <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <Card title="Needs attention" description="Latest failures across all workspaces. Click one to open the workspace." icon={AlertTriangle} accent="#F87171">
                    {data.problems.length === 0 ? (
                        <p className="text-[13px]" style={{ color: "var(--text-3)" }}>Nothing failing right now.</p>
                    ) : (
                        <div className="divide-y" style={{ borderColor: "var(--line)" }}>
                            {data.problems.slice(0, 12).map((p) => (
                                <button key={p.kind + p.ref} type="button" onClick={() => router.push(`/admin/workspaces/${p.workspace_id}`)} className="flex w-full items-start gap-3 py-2.5 text-left hover:bg-white/[0.02]">
                                    <Badge tone="red">{p.kind}</Badge>
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-[12.5px] font-semibold text-white">{p.workspace}</span>
                                        <span className="block truncate text-[12px]" style={{ color: "var(--text-2)" }}>{p.detail}</span>
                                    </span>
                                    <span className="shrink-0 text-[11px]" style={{ color: "var(--text-3)" }}>{p.at ? fmtDate(p.at, true) : ""}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    {data.problems.length > 12 && <Link href="/admin/voice" className="mt-2 inline-block text-[12px] font-semibold text-[#F9A8D4] hover:underline">See all in Voice operations →</Link>}
                </Card>

                <div className="space-y-5">
                    <Card title="Open support tickets" description="Workspaces waiting on the team." icon={LifeBuoy} accent="#F59E0B">
                        {needTickets.length === 0 ? (
                            <p className="text-[13px]" style={{ color: "var(--text-3)" }}>No open tickets.</p>
                        ) : (
                            <div className="space-y-1.5">
                                {needTickets.map((w) => (
                                    <Link key={w.id} href={`/admin/workspaces/${w.id}?tab=support`} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-white/[0.04]">
                                        <span className="truncate text-white">{w.name}</span>
                                        <Badge tone="amber">{w.open_tickets} open</Badge>
                                    </Link>
                                ))}
                            </div>
                        )}
                        <Link href="/admin/support" className="mt-3 inline-block text-[12px] font-semibold text-[#F9A8D4] hover:underline">All tickets →</Link>
                    </Card>
                    <Card title="Newest workspaces" icon={Users} accent={ACCENT}>
                        <div className="space-y-1.5">
                            {data.workspaces.slice(0, 8).map((w) => (
                                <Link key={w.id} href={`/admin/workspaces/${w.id}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-white/[0.04]">
                                    <span className="min-w-0">
                                        <span className="block truncate text-white">{w.name}</span>
                                        <span className="block truncate text-[11px]" style={{ color: "var(--text-3)" }}>{w.owner_email ?? "—"}</span>
                                    </span>
                                    <span className="shrink-0 text-[11px]" style={{ color: "var(--text-3)" }}>{fmtDate(w.created_at)}</span>
                                </Link>
                            ))}
                        </div>
                    </Card>
                </div>
            </div>
        </div>
    );
}
