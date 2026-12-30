"use client";

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, LifeBuoy, MessageCircleQuestion, Plus, RefreshCw } from "lucide-react";
import { Badge, Button, EmptyState, fmtDate } from "@/components/saas/ui";
import { openHelp } from "@/components/support/open-help";

type Ticket = { id: string; ticket_number: number; subject: string; message: string; category: string; priority: string; status: string; replies: { from: string; text: string; at: string }[]; created_at: string; updated_at: string };
const STATUS: Record<string, { tone: "amber" | "blue" | "violet" | "green"; label: string }> = {
    open: { tone: "amber", label: "Open" },
    in_progress: { tone: "blue", label: "In progress" },
    waiting: { tone: "violet", label: "Waiting for you" },
    resolved: { tone: "green", label: "Resolved" },
};

/** The workspace's real support tickets (Supabase) with the developer team's replies. */
export function MyTickets() {
    const { query } = useDateRange();
    const [tickets, setTickets] = useState<Ticket[] | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const load = () => {
        setLoading(true);
        fetch(`/api/support/tickets?${query}`, { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => setTickets(d.tickets ?? []))
            .catch(() => setTickets([]))
            .finally(() => setLoading(false));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(load, [query]);

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-[18px] font-semibold text-fg">Your support tickets</h2>
                    <p className="text-[12.5px] text-fg-3">Our developer team gets every ticket by e-mail and answers here. Open tickets always show; the date range filters resolved ones.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <DateRangePicker />
                    <Button variant="ghost" icon={RefreshCw} loading={loading} onClick={load} aria-label="Refresh" />
                    <Button variant="secondary" icon={MessageCircleQuestion} onClick={() => openHelp({ tab: "chat" })}>
                        Ask the assistant
                    </Button>
                    <Button variant="primary" icon={Plus} onClick={() => openHelp({ tab: "ticket" })}>
                        New ticket
                    </Button>
                </div>
            </div>
            {tickets && tickets.length === 0 ? (
                <EmptyState icon={LifeBuoy} title="No tickets in this period" description="Stuck anywhere? Ask the assistant first, it knows the whole setup. Or open a ticket and a developer will help." />
            ) : (
                <div className="glass divide-y rounded-2xl" style={{ borderColor: "var(--line)" }}>
                    {(tickets ?? []).map((t) => {
                        const st = STATUS[t.status] ?? STATUS.open;
                        return (
                            <div key={t.id} className="px-4 py-3">
                                <button type="button" onClick={() => setOpen(open === t.id ? null : t.id)} className="flex w-full items-center gap-3 text-left">
                                    <span className="w-14 shrink-0 font-mono text-[12px] text-fg-3">#{t.ticket_number}</span>
                                    <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-fg">{t.subject}</span>
                                    {t.replies?.length > 0 && <Badge tone="violet">{t.replies.length} repl{t.replies.length === 1 ? "y" : "ies"}</Badge>}
                                    <Badge tone={st.tone} dot>
                                        {st.label}
                                    </Badge>
                                    <span className="hidden w-[140px] text-right text-[11.5px] text-fg-3 sm:block">{fmtDate(t.created_at, true)}</span>
                                    {open === t.id ? <ChevronUp size={14} className="text-fg-3" /> : <ChevronDown size={14} className="text-fg-3" />}
                                </button>
                                {open === t.id && (
                                    <div className="mt-3 space-y-2 pl-14">
                                        <div className="glass-inset whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-[13px] text-fg">{t.message}</div>
                                        {t.replies?.map((r, i) => (
                                            <div key={i} className="whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-[13px] text-fg" style={{ background: "rgba(139,92,246,0.10)", border: "1px solid rgba(139,92,246,0.25)" }}>
                                                <p className="mb-1 text-[11px] font-semibold text-violet2">
                                                    {r.from} · {fmtDate(r.at, true)}
                                                </p>
                                                {r.text}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
