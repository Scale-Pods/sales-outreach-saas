'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, LifeBuoy, Loader2, Search } from 'lucide-react';
import { InfoHoverCard } from '@/components/email/ui/InfoHoverCard';

interface AdminTicketRow {
  id: string;
  ticket_number: number;
  workspace_id: string | null;
  workspace_name: string;
  customer_email: string;
  subject: string;
  category: string;
  status: string;
  priority: string;
  assigned_admin_email: string | null;
  updated_at: string;
}

function formatTs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function AdminTicketsView() {
  const [statusFilter, setStatusFilter] = useState('all');
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<AdminTicketRow[]>([]);
  const [openCount, setOpenCount] = useState(0);

  const loadTickets = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (activeQuery) params.set('q', activeQuery);
      const res = await fetch(`/api/email/admin/tickets?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Failed loading tickets (${res.status})`);
      }
      setTickets(data.tickets || []);
      setOpenCount(Number(data.open_count || 0));
    } catch (err: any) {
      setError(err?.message || 'Failed loading tickets');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, activeQuery]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  return (
    <div className="space-y-5 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <LifeBuoy className="w-4 h-4 text-blue-400 shrink-0" />
            <h1 className="text-lg font-semibold text-zinc-100 truncate">
              Support Tickets ({openCount} active)
            </h1>
            <InfoHoverCard
              title="Split-Pane Support Workbench"
              description="Open any ticket to chat live with screenshots/videos on the left while inspecting & fixing that workspace on the right."
            />
          </div>
          <p className="text-xs text-zinc-400 truncate">
            Live customer threads paired directly with tenant telemetry and audited remediation controls.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActiveQuery(queryInput.trim());
          }}
          className="flex items-center gap-2 min-w-0"
        >
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-w-0 truncate pr-8 bg-[#16161A] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="open">Open</option>
            <option value="in_progress">In Progress</option>
            <option value="waiting_customer">Waiting Customer</option>
            <option value="resolved">Resolved</option>
          </select>

          <div className="relative w-56 min-w-0">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Subject, email, #..."
              className="w-full bg-[#16161A] border border-white/[0.08] rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
            />
          </div>
        </form>
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/20 text-red-300 text-xs rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 min-w-0">
        <div className="w-full max-w-full overflow-x-auto border border-white/[0.08] rounded-lg">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#16161A] border-b border-white/[0.08] text-[11px] text-zinc-400">
                <th className="py-2.5 px-3">Ticket</th>
                <th className="py-2.5 px-3">Workspace / Customer</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Priority</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Updated</th>
                <th className="py-2.5 px-3 text-right">Workbench</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-zinc-400">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading support queue...
                    </span>
                  </td>
                </tr>
              ) : tickets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-zinc-500">
                    No support tickets matching filter.
                  </td>
                </tr>
              ) : (
                tickets.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-3 max-w-[260px]">
                      <div className="font-medium text-zinc-100 truncate">
                        #{t.ticket_number} · {t.subject}
                      </div>
                      <div className="text-[11px] font-mono text-zinc-500 truncate">{t.id}</div>
                    </td>
                    <td className="py-2.5 px-3 max-w-[200px]">
                      <div className="text-zinc-200 truncate">{t.workspace_name}</div>
                      <div className="text-[11px] text-zinc-400 truncate">
                        {t.customer_email || '—'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap">{t.category}</td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap">{t.priority}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                          t.status === 'resolved'
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            : t.status === 'open'
                            ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                            : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-zinc-400">
                      {formatTs(t.updated_at)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <Link
                        href={`/admin/email/tickets/${t.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#2563EB] hover:bg-blue-500 text-xs font-medium text-white"
                      >
                        Open Workbench
                        <ArrowUpRight className="w-3 h-3" />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
