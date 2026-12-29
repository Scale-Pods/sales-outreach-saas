"use client";

import { PagedItems } from "@/components/ui/pager";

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
    const needTickets = data.workspaces.filter((w) => w.open_tickets > 0).sort((a, b) => b.open_tickets - a.open_tickets);

    return (
        <div className="space-y-6">
            <PageHeader
                icon={LayoutDashboard}
                accent={ACCENT}
                eyebrow="Developer portal"
                title="Platform overview"
                description="Every client workspace across voice and email. Open a workspace to see its data, fix problems, or enter it as the client."
                actions={<Button variant="secondary" icon={RefreshCw} loading={loading} onClick={reload} title="Read the latest figures">Refresh</Button>}
            />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
                <StatCard label="Workspaces" value={t.workspaces} icon={Building2} accent={ACCENT} hint={`${t.users} logins`} info="One workspace per client account. Logins are the people who can sign in." />
                <StatCard label="Live calls" value={t.active_calls} icon={Phone} accent="#8B5CF6" hint={`${t.calls_24h} calls in 24h`} info="Voice calls in progress right now, across all clients." />
                <StatCard label="Voice agents" value={t.agents} icon={Phone} accent="rgb(var(--violet))" hint={`${t.campaigns} campaigns · ${t.leads} leads`} info="Voice agents set up by all clients. Campaigns and leads count every channel." />
                <StatCard label="Email inboxes" value={t.inboxes ?? 0} icon={Mail} accent="#3B82F6" hint={`${t.emails_24h ?? 0} e-mails sent in 24h`} info="Mailboxes clients have added, working or not. Sent counts every outgoing e-mail in the last 24 hours." />
                <StatCard label="Open tickets" value={t.open_tickets ?? 0} icon={LifeBuoy} accent="#F59E0B" hint={`${t.urgent_tickets ?? 0} high / urgent`} info="Support tickets not marked resolved yet." />
                <StatCard label="Problems" value={data.problems.length} icon={AlertTriangle} accent="#EF4444" hint="Calls, deploys, crawls, inboxes" info="Latest failures: calls, voice agent deploys, knowledge crawls and mailboxes that need attention. WhatsApp problems are under Health & problems." />
            </div>

            <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <Card info="The same failures as the Problems figure, newest first. Opening one changes nothing." title="Needs attention" description="Latest failures across all workspaces. Click one to open the workspace." icon={AlertTriangle} accent="#EF4444">
                    {data.problems.length === 0 ? (
                        <p className="text-[13px]" style={{ color: "var(--text-3)" }}>Nothing failing right now.</p>
                    ) : (
                        <div className="divide-y" style={{ borderColor: "var(--line)" }}>
                            <PagedItems size={8}>{data.problems.map((p) => (
                                <button key={p.kind + p.ref} type="button" onClick={() => router.push(`/admin/workspaces/${p.workspace_id}`)} className="flex w-full items-start gap-3 py-2.5 text-left hover:bg-tint/[0.02]">
                                    <Badge tone="red">{p.kind}</Badge>
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-[12.5px] font-semibold text-fg">{p.workspace}</span>
                                        <span className="block truncate text-[12px]" style={{ color: "var(--text-2)" }}>{p.detail}</span>
                                    </span>
                                    <span className="shrink-0 text-[11px]" style={{ color: "var(--text-3)" }}>{p.at ? fmtDate(p.at, true) : ""}</span>
                                </button>
                            ))}</PagedItems>
                        </div>
                    )}
                </Card>

                <div className="space-y-5">
                    <Card info="Which clients are waiting for an answer, most tickets first." title="Open support tickets" description="Workspaces waiting on the team." icon={LifeBuoy} accent="#F59E0B">
                        {needTickets.length === 0 ? (
                            <p className="text-[13px]" style={{ color: "var(--text-3)" }}>No open tickets.</p>
                        ) : (
                            <div className="space-y-1.5">
                                <PagedItems size={6}>{needTickets.map((w) => (
                                    <Link key={w.id} href={`/admin/workspaces/${w.id}?tab=support`} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-tint/[0.04]">
                                        <span className="truncate text-fg">{w.name}</span>
                                        <Badge tone="amber">{w.open_tickets} open</Badge>
                                    </Link>
                                ))}</PagedItems>
                            </div>
                        )}
                        <Link href="/admin/support" className="mt-3 inline-block text-[12px] font-semibold text-brand hover:underline">All tickets →</Link>
                    </Card>
                    <Card info="The eight most recent sign-ups." title="Newest workspaces" icon={Users} accent={ACCENT}>
                        <div className="space-y-1.5">
                            {data.workspaces.slice(0, 8).map((w) => (
                                <Link key={w.id} href={`/admin/workspaces/${w.id}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-tint/[0.04]">
                                    <span className="min-w-0">
                                        <span className="block truncate text-fg">{w.name}</span>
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
