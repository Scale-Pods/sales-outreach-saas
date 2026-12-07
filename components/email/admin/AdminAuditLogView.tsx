'use client';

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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const loadLogs = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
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
  }, [actionFilter, adminEmailFilter, workspaceFilter, ticketFilter]);

  useEffect(() => {
    loadLogs();
  }, []);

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
          <ClipboardList className="w-4 h-4 text-zinc-400 shrink-0" />
          <h1 className="text-lg font-semibold text-zinc-100 truncate">Immutable Admin Audit Log</h1>
          <InfoHoverCard
            title="Append-Only Guarantee"
            description="ops.admin_audit_logs revokes UPDATE/DELETE/TRUNCATE and blocks row mutation triggers at Postgres level."
          />
        </div>
        <p className="text-xs text-zinc-400 truncate">
          Every /api/admin call records actor identity, target workspace, ticket, IP, and state diffs.
        </p>
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/20 text-red-300 text-xs rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      <form
        onSubmit={handleFilterSubmit}
        className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
      >
        <input
          type="text"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          placeholder="Filter action (e.g. reveal_pii)"
          className="bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
        />
        <input
          type="text"
          value={adminEmailFilter}
          onChange={(e) => setAdminEmailFilter(e.target.value)}
          placeholder="Admin email"
          className="bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
        />
        <input
          type="text"
          value={workspaceFilter}
          onChange={(e) => setWorkspaceFilter(e.target.value)}
          placeholder="Workspace UUID"
          className="bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none font-mono"
        />
        <input
          type="text"
          value={ticketFilter}
          onChange={(e) => setTicketFilter(e.target.value)}
          placeholder="Ticket ID"
          className="bg-[#16161A] border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
        />
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-xs font-medium text-white transition-colors"
        >
          <Search className="w-3.5 h-3.5" />
          Apply Filters
        </button>
      </form>

      <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 min-w-0">
        <div className="w-full max-w-full overflow-x-auto border border-white/[0.08] rounded-lg">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#16161A] border-b border-white/[0.08] text-[11px] text-zinc-400">
                <th className="py-2.5 px-3">Timestamp</th>
                <th className="py-2.5 px-3">Admin</th>
                <th className="py-2.5 px-3">Action</th>
                <th className="py-2.5 px-3">Target Workspace</th>
                <th className="py-2.5 px-3">Ticket / Reason</th>
                <th className="py-2.5 px-3 text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-zinc-400">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading audit logs...
                    </span>
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-zinc-500">
                    No matching audit records.
                  </td>
                </tr>
              ) : (
                logs.map((row) => {
                  const hasDiff = Boolean(row.before_state || row.after_state);
                  const open = expandedIds.has(row.id);
                  return (
                    <React.Fragment key={row.id}>
                      <tr className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-zinc-400">
                          {formatTs(row.created_at)}
                        </td>
                        <td className="py-2.5 px-3 max-w-[180px] truncate text-zinc-200">
                          {row.admin_email}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-blue-300 whitespace-nowrap">
                          {row.action}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                          {row.target_workspace_id ? (
                            <Link
                              href={`/admin/email/workspaces/${row.target_workspace_id}`}
                              className="text-zinc-300 hover:text-white underline decoration-white/20"
                            >
                              {row.target_workspace_id.slice(0, 8)}…
                            </Link>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 px-3 max-w-[260px] truncate text-zinc-400">
                          {[row.ticket_id, row.reason].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {hasDiff ? (
                            <button
                              type="button"
                              onClick={() => toggleRow(row.id)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#16161A] border border-white/[0.08] text-[11px] text-zinc-300 hover:text-white"
                            >
                              {open ? (
                                <ChevronDown className="w-3 h-3" />
                              ) : (
                                <ChevronRight className="w-3 h-3" />
                              )}
                              JSON
                            </button>
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                        </td>
                      </tr>
                      {open && hasDiff && (
                        <tr>
                          <td colSpan={6} className="p-3 bg-[#09090B]">
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                              <div className="min-w-0">
                                <div className="text-[10px] font-mono uppercase text-zinc-500 mb-1">
                                  before_state
                                </div>
                                <pre className="text-[11px] font-mono text-zinc-300 overflow-x-auto">
                                  {JSON.stringify(row.before_state, null, 2)}
                                </pre>
                              </div>
                              <div className="min-w-0">
                                <div className="text-[10px] font-mono uppercase text-zinc-500 mb-1">
                                  after_state
                                </div>
                                <pre className="text-[11px] font-mono text-zinc-300 overflow-x-auto">
                                  {JSON.stringify(row.after_state, null, 2)}
                                </pre>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
