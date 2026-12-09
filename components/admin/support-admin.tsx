"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, LifeBuoy, RefreshCw, Send } from "lucide-react";
import { Badge, Button, EmptyState, Select, Textarea, fmtDate, toast } from "@/components/saas/ui";

type Ticket = {
    id: string;
    ticket_number: number;
    global_number?: number | null;
    workspace_id: string;
    workspaces?: { name: string } | null;
    user_email: string | null;
    subject: string;
    message: string;
    category: string;
    priority: string;
    status: string;
    source: string;
    page: string | null;
    context: Record<string, unknown>;
    replies: { from: string; by?: string; text: string; at: string }[];
    emailed_at: string | null;
    created_at: string;
};
const PRI_TONE: Record<string, "slate" | "blue" | "amber" | "red"> = { low: "slate", normal: "blue", high: "amber", urgent: "red" };

/**
 * Developer portal → Support: every customer ticket (or one workspace's with `workspaceId`), its setup snapshot,
 * status and replies. ?ticket=<id> (from the ticket e-mail) opens and scrolls to that ticket.
 */
export function SupportAdmin({ workspaceId, query = "" }: { workspaceId?: string; query?: string }) {
    const [tickets, setTickets] = useState<Ticket[] | null>(null);
    const [configured, setConfigured] = useState(true);
    const [filter, setFilter] = useState("open_any");
    const [open, setOpen] = useState<string | null>(null);
    const [reply, setReply] = useState("");
    const [busy, setBusy] = useState(false);
    const load = useCallback(
        () =>
            fetch(`/api/admin/support${workspaceId ? `?workspace=${workspaceId}` : ""}`, { cache: "no-store" })
                .then((r) => r.json())
                .then((d) => (setTickets(d.tickets ?? []), setConfigured(d.configured !== false)))
                .catch(() => setTickets([])),
        [workspaceId],
    );
    useEffect(() => {
        load();
        const sp = new URLSearchParams(window.location.search);
        const id = sp.get("ticket") || sp.get("support");
        if (id) {
            // opened from the ticket e-mail: show it whatever its status, and scroll to it
            setOpen(id);
            setFilter("all");
            setTimeout(() => document.getElementById(`ticket-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 600);
        }
    }, [load]);

    const patch = async (id: string, body: { status?: string; reply?: string }) => {
        setBusy(true);
        try {
            const r = await fetch("/api/admin/support", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...body }) });
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Failed");
            await load();
            if (body.reply) setReply("");
            toast(body.reply ? "Reply sent: the customer sees it on Help & support" : "Status updated");
        } catch (e) {
            toast("Could not update", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const q = query.trim().toLowerCase();
    const list = (tickets ?? []).filter(
        (t) =>
            (filter === "all" || (filter === "open_any" ? t.status !== "resolved" : t.status === filter)) &&
            (!q || `${t.subject} ${t.user_email} ${t.workspaces?.name} ${t.ticket_number} sp-${t.global_number ?? ""}`.toLowerCase().includes(q)),
    );

    if (!configured) return <EmptyState icon={LifeBuoy} title="Support tickets not set up" description="Run supabase/migrations/shared/20261202_support_runs_ai_key.sql in Supabase." />;
    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
                <Select className="w-[220px]" value={filter} onChange={(e) => setFilter(e.target.value)} options={[{ value: "open_any", label: "Not resolved" }, { value: "open", label: "Open" }, { value: "in_progress", label: "In progress" }, { value: "waiting", label: "Waiting for customer" }, { value: "resolved", label: "Resolved" }, { value: "all", label: "All tickets" }]} />
                <Button size="sm" variant="ghost" icon={RefreshCw} onClick={load}>
                    Refresh
                </Button>
            </div>
            {list.length === 0 ? (
                <EmptyState icon={LifeBuoy} title="No tickets here" description="New tickets from the setup guide, the help assistant and Help & support appear here and are e-mailed to the team." />
            ) : (
                <div className="glass divide-y rounded-2xl" style={{ borderColor: "var(--line)" }}>
                    {list.map((t) => (
                        <div key={t.id} id={`ticket-${t.id}`} className="px-4 py-3">
                            <button type="button" onClick={() => setOpen(open === t.id ? null : t.id)} className="flex w-full items-center gap-3 text-left">
                                <span className="w-16 shrink-0 font-mono text-[12px] leading-tight text-white/40" title="Ticket number within this workspace · platform reference">
                                    #{t.ticket_number}
                                    {t.global_number ? <span className="block text-[10px] text-white/25">SP-{t.global_number}</span> : null}
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[13.5px] font-semibold text-white">{t.subject}</span>
                                    <span className="block truncate text-[11.5px] text-white/45">
                                        {t.workspaces?.name ?? t.workspace_id} · {t.user_email} · {t.category} · via {t.source}
                                    </span>
                                </span>
                                <Badge tone={PRI_TONE[t.priority] ?? "slate"}>{t.priority}</Badge>
                                <Badge tone={t.status === "resolved" ? "green" : t.status === "open" ? "amber" : "violet"} dot>
                                    {t.status.replace("_", " ")}
                                </Badge>
                                <span className="hidden w-[130px] text-right text-[11.5px] text-white/40 md:block">{fmtDate(t.created_at, true)}</span>
                                {open === t.id ? <ChevronUp size={14} className="text-white/40" /> : <ChevronDown size={14} className="text-white/40" />}
                            </button>
                            {open === t.id && (
                                <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                                    <div className="space-y-2">
                                        <div className="glass-inset whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-[13px] text-white/85">{t.message}</div>
                                        {t.replies?.map((r, i) => (
                                            <div key={i} className="whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-[13px] text-white/85" style={{ background: "rgba(139,92,246,0.10)", border: "1px solid rgba(139,92,246,0.25)" }}>
                                                <p className="mb-1 text-[11px] font-semibold text-[#C4B5FD]">
                                                    {r.by ?? r.from} · {fmtDate(r.at, true)}
                                                </p>
                                                {r.text}
                                            </div>
                                        ))}
                                        <Textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to the customer (shown on their Help & support page)…" />
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Button size="sm" variant="primary" icon={Send} loading={busy} disabled={!reply.trim()} onClick={() => patch(t.id, { reply, status: t.status === "open" ? "in_progress" : undefined })}>
                                                Send reply
                                            </Button>
                                            <Select className="w-[200px]" value={t.status} onChange={(e) => patch(t.id, { status: e.target.value })} options={[{ value: "open", label: "Open" }, { value: "in_progress", label: "In progress" }, { value: "waiting", label: "Waiting for customer" }, { value: "waiting_customer", label: "Waiting for customer (email)" }, { value: "resolved", label: "Resolved" }]} />
                                            <a className="inline-flex h-8 items-center px-2 text-[12px] font-semibold text-[#C4B5FD] hover:underline" href={`/admin/email/tickets/${t.id}`}>
                                                Open in workbench
                                            </a>
                                            {!workspaceId && (
                                                <Link className="inline-flex h-8 items-center px-2 text-[12px] font-semibold text-[#F9A8D4] hover:underline" href={`/admin/workspaces/${t.workspace_id}`}>
                                                    Open workspace
                                                </Link>
                                            )}
                                        </div>
                                    </div>
                                    <div className="glass-inset rounded-xl p-3">
                                        <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/40">
                                            Setup when sent · page {t.page ?? "—"} · {t.emailed_at ? "e-mailed" : "not e-mailed"}
                                        </p>
                                        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-white/70">{JSON.stringify(t.context, null, 2)}</pre>
                                    </div>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
