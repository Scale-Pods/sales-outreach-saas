'use client';

import { PagedItems } from '@/components/ui/pager';

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, LifeBuoy, Loader2, Search } from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';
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
  diagnosis_summary?: { critical: number; warning: number; info: number } | null;
}

/** Small marker from the health check taken when the ticket came in. */
function DiagnosisMarker({ s }: { s: AdminTicketRow['diagnosis_summary'] }) {
  if (!s) return null;
  if (s.critical > 0) {
    return (
      <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-danger/10 text-danger">
        {s.critical} urgent
      </span>
    );
  }
  if (s.warning > 0) {
    return (
      <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-warning/10 text-warning">
        {s.warning} to check
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-tint/[0.06] text-fg-3">
      Healthy
    </span>
  );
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
  const { query: dateQuery } = useDateRange();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<AdminTicketRow[]>([]);
  const [openCount, setOpenCount] = useState(0);

  const loadTickets = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams(dateQuery);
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
  }, [statusFilter, activeQuery, dateQuery]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  return (
    <div className="space-y-5 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <LifeBuoy className="w-4 h-4 text-brand shrink-0" />
            <h1 className="text-lg font-semibold text-fg truncate">
              Support Tickets ({openCount} active)
            </h1>
            <InfoHoverCard
              title="Split-Pane Support Workbench"
              description="Open any ticket to chat live with screenshots/videos on the left while inspecting & fixing that workspace on the right."
            />
          </div>
          <p className="text-xs text-fg-3 truncate">
            Live customer threads paired directly with tenant telemetry and audited remediation controls.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActiveQuery(queryInput.trim());
          }}
          className="flex flex-wrap items-center gap-2 min-w-0"
        >
          <DateRangePicker />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-w-0 truncate pr-8 bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="open">Open</option>
            <option value="in_progress">In Progress</option>
            <option value="waiting_customer">Waiting Customer</option>
            <option value="resolved">Resolved</option>
          </select>

          <div className="relative w-56 min-w-0">
            <Search className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Subject, email, #..."
              className="w-full bg-surface-2 border border-tint/[0.08] rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-fg placeholder:text-fg-3 outline-none"
            />
          </div>
        </form>
      </div>

      {error && (
        <div className="bg-danger/10 border border-danger/20 text-danger text-xs rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 min-w-0">
        <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                <th className="py-2.5 px-3">Ticket<InfoDot label="Ticket">Number, subject and id. A coloured mark shows problems the app found when it was raised.</InfoDot></th>
                <th className="py-2.5 px-3">Workspace / Customer</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Priority</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Updated</th>
                <th className="py-2.5 px-3 text-right">Workbench<InfoDot label="Workbench">Chat with the customer beside their account's checks and fixes.</InfoDot></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tint/[0.06]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-fg-3">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading support queue...
                    </span>
                  </td>
                </tr>
              ) : tickets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-fg-3">
                    No support tickets matching filter.
                  </td>
                </tr>
              ) : (
                <PagedItems size={15} cols={7}>{tickets.map((t) => (
                  <tr key={t.id} className="hover:bg-tint/[0.02]">
                    <td className="py-2.5 px-3 max-w-[260px]">
                      <div className="font-medium text-fg truncate">
                        #{t.ticket_number} · {t.subject}
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <DiagnosisMarker s={t.diagnosis_summary} />
                        <span className="text-[11px] font-mono text-fg-3 truncate">{t.id}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 max-w-[200px]">
                      <div className="text-fg truncate">{t.workspace_name}</div>
                      <div className="text-[11px] text-fg-3 truncate">
                        {t.customer_email || '—'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap">{t.category}</td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap">{t.priority}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                          t.status === 'resolved'
                            ? 'bg-success/10 text-success border-success/20'
                            : t.status === 'open'
                            ? 'bg-brand/15 text-brand border-brand/30'
                            : 'bg-warning/10 text-warning border-warning/20'
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-fg-3">
                      {formatTs(t.updated_at)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <Link
                        href={`/admin/email/tickets/${t.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white"
                      >
                        Open Workbench
                        <ArrowUpRight className="w-3 h-3" />
                      </Link>
                    </td>
                  </tr>
                ))}</PagedItems>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
