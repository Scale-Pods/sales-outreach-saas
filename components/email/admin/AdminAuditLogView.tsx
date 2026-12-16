'use client';

import { PagedItems } from '@/components/ui/pager';

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight, ClipboardList, Loader2, Search } from 'lucide-react';
import { InfoHoverCard } from '@/components/email/ui/InfoHoverCard';

interface AuditLogRow {
  id: string;
  admin_user_id: string;
  admin_email: string;
  target_workspace_id: string | null;
  action: string;
  ticket_id: string | null;
  reason: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

function formatTs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function AdminAuditLogView() {
  const [actionFilter, setActionFilter] = useState('');
  const [adminEmailFilter, setAdminEmailFilter] = useState('');
  const [workspaceFilter, setWorkspaceFilter] = useState('');
  const [ticketFilter, setTicketFilter] = useState('');
  const { query: dateQuery } = useDateRange();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const loadLogs = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams(dateQuery);
      if (actionFilter.trim()) params.set('action', actionFilter.trim());
      if (adminEmailFilter.trim()) params.set('adminEmail', adminEmailFilter.trim());
      if (workspaceFilter.trim()) params.set('workspaceId', workspaceFilter.trim());
      if (ticketFilter.trim()) params.set('ticketId', ticketFilter.trim());

      const res = await fetch(`/api/email/admin/audit?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Failed to load audit logs (${res.status})`);
      }
      setLogs(data.logs || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  }, [actionFilter, adminEmailFilter, workspaceFilter, ticketFilter, dateQuery]);

  // the text filters apply on submit; a new date range applies at once
  useEffect(() => {
    loadLogs();
  }, [dateQuery]);

  const toggleRow = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleFilterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadLogs();
  };

  return (
    <div className="space-y-5 min-w-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <ClipboardList className="w-4 h-4 text-fg-3 shrink-0" />
          <h1 className="text-lg font-semibold text-fg truncate">Immutable Admin Audit Log</h1>
          <InfoHoverCard
            title="Append-Only Guarantee"
            description="ops.admin_audit_logs revokes UPDATE/DELETE/TRUNCATE and blocks row mutation triggers at Postgres level."
          />
        </div>
        <p className="text-xs text-fg-3 truncate">
          Every /api/admin call records actor identity, target workspace, ticket, IP, and state diffs.
        </p>
      </div>

      <DateRangePicker align="start" />

      {error && (
        <div className="bg-red-500/10 border border-red-500/20 text-danger text-xs rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      <form
        onSubmit={handleFilterSubmit}
        className="bg-surface border border-tint/[0.08] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
      >
        <input
          type="text"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          placeholder="Filter action (e.g. reveal_pii)"
          className="bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-1.5 text-xs text-fg placeholder:text-fg-3 outline-none"
        />
        <input
          type="text"
          value={adminEmailFilter}
          onChange={(e) => setAdminEmailFilter(e.target.value)}
          placeholder="Admin email"
          className="bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-1.5 text-xs text-fg placeholder:text-fg-3 outline-none"
        />
        <input
          type="text"
          value={workspaceFilter}
          onChange={(e) => setWorkspaceFilter(e.target.value)}
          placeholder="Workspace UUID"
          className="bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-1.5 text-xs text-fg placeholder:text-fg-3 outline-none font-mono"
        />
        <input
          type="text"
          value={ticketFilter}
          onChange={(e) => setTicketFilter(e.target.value)}
          placeholder="Ticket ID"
          className="bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-1.5 text-xs text-fg placeholder:text-fg-3 outline-none"
        />
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white transition-colors"
        >
          <Search className="w-3.5 h-3.5" />
          Apply Filters
        </button>
      </form>

      <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 min-w-0">
        <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                <th className="py-2.5 px-3">Timestamp</th>
                <th className="py-2.5 px-3">Admin</th>
                <th className="py-2.5 px-3">Action</th>
                <th className="py-2.5 px-3">Target Workspace</th>
                <th className="py-2.5 px-3">Ticket / Reason</th>
                <th className="py-2.5 px-3 text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tint/[0.06]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-fg-3">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading audit logs...
                    </span>
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-fg-3">
                    No matching audit records.
                  </td>
                </tr>
              ) : (
                <PagedItems size={15} cols={6}>{logs.map((row) => {
                  const hasDiff = Boolean(row.before_state || row.after_state);
                  const open = expandedIds.has(row.id);
                  return (
                    <React.Fragment key={row.id}>
                      <tr className="hover:bg-tint/[0.02]">
                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-fg-3">
                          {formatTs(row.created_at)}
                        </td>
                        <td className="py-2.5 px-3 max-w-[180px] truncate text-fg">
                          {row.admin_email}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-brand whitespace-nowrap">
                          {row.action}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                          {row.target_workspace_id ? (
                            <Link
                              href={`/admin/email/workspaces/${row.target_workspace_id}`}
                              className="text-fg-2 hover:text-fg underline decoration-white/20"
                            >
                              {row.target_workspace_id.slice(0, 8)}…
                            </Link>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-3 max-w-[260px] truncate text-fg-3">
                          {[row.ticket_id, row.reason].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {hasDiff ? (
                            <button
                              type="button"
                              onClick={() => toggleRow(row.id)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-[11px] text-fg-2 hover:text-fg"
                            >
                              {open ? (
                                <ChevronDown className="w-3 h-3" />
                              ) : (
                                <ChevronRight className="w-3 h-3" />
                              )}
                              JSON
                            </button>
                          ) : (
                            <span className="text-fg-4">—</span>
                          )}
                        </td>
                      </tr>
                      {open && hasDiff && (
                        <tr>
                          <td colSpan={6} className="p-3 bg-canvas">
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                              <div className="min-w-0">
                                <div className="text-[10px] font-mono uppercase text-fg-3 mb-1">
                                  before_state
                                </div>
                                <pre className="text-[11px] font-mono text-fg-2 overflow-x-auto">
                                  {JSON.stringify(row.before_state, null, 2)}
                                </pre>
                              </div>
                              <div className="min-w-0">
                                <div className="text-[10px] font-mono uppercase text-fg-3 mb-1">
                                  after_state
                                </div>
                                <pre className="text-[11px] font-mono text-fg-2 overflow-x-auto">
                                  {JSON.stringify(row.after_state, null, 2)}
                                </pre>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}</PagedItems>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
