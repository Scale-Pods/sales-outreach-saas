'use client';

import { PagedItems } from '@/components/ui/pager';

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight, ClipboardList, Loader2, Search, Undo2 } from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';
import { AdminStepUpModal } from './AdminStepUpModal';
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
  undo?: { undoable: boolean; label?: string; reason?: string; turnsSendingBackOn?: boolean; undone?: boolean } | null;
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

  // Undo: one row at a time; a ticket and a reason are optional.
  const [undoRowId, setUndoRowId] = useState<string | null>(null);
  const [undoTicket, setUndoTicket] = useState('');
  const [undoReason, setUndoReason] = useState('');
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoBanner, setUndoBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [stepUp, setStepUp] = useState<{ retry: () => Promise<void> } | null>(null);

  const openUndo = (row: AuditLogRow) => {
    setUndoRowId(row.id);
    setUndoTicket(row.ticket_id || '');
    setUndoReason('');
    setUndoBanner(null);
  };

  const submitUndo = (row: AuditLogRow) => {
    const run = async () => {
      try {
        setUndoBusy(true);
        setUndoBanner(null);
        const res = await fetch(`/api/email/admin/audit/${encodeURIComponent(row.id)}/undo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticketId: undoTicket.trim(), reason: undoReason.trim() }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
          setStepUp({ retry: run });
          return;
        }
        if (!res.ok || !json.ok) throw new Error(json.error || `Undo failed (${res.status})`);
        setUndoBanner({ type: 'ok', text: json.undo?.message || 'Undone' });
        setUndoRowId(null);
        await loadLogs();
      } catch (err: any) {
        setUndoBanner({ type: 'err', text: err?.message || 'Undo failed' });
      } finally {
        setUndoBusy(false);
      }
    };
    void run();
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

      {undoBanner && (
        <div
          className={`text-xs rounded-lg px-4 py-3 border ${
            undoBanner.type === 'ok' ? 'bg-success/10 border-success/20 text-success' : 'bg-danger/10 border-danger/20 text-danger'
          }`}
        >
          {undoBanner.text}
        </div>
      )}

      <AdminStepUpModal
        open={Boolean(stepUp)}
        actionLabel="Undo this change"
        onClose={() => {
          setStepUp(null);
          setUndoBusy(false);
        }}
        onVerified={async () => {
          const retry = stepUp?.retry;
          setStepUp(null);
          if (retry) await retry();
        }}
      />

      {error && (
        <div className="bg-danger/10 border border-danger/20 text-danger text-xs rounded-lg px-4 py-3">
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
          placeholder="Ticket ID (optional)"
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
                <th className="py-2.5 px-3">Action<InfoDot label="Action">The fix or lookup that was run from this portal.</InfoDot></th>
                <th className="py-2.5 px-3">Target Workspace</th>
                <th className="py-2.5 px-3">Ticket / Reason<InfoDot label="Ticket / Reason">Why it was done, if it was noted.</InfoDot></th>
                <th className="py-2.5 px-3 text-right">State<InfoDot label="State">Undo puts the old values back, if nothing has changed them since. JSON shows before and after.</InfoDot></th>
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
                          {row.undo?.undoable ? (
                            <button
                              type="button"
                              onClick={() => (undoRowId === row.id ? setUndoRowId(null) : openUndo(row))}
                              title={row.undo.label}
                              className="inline-flex items-center gap-1 px-2 py-0.5 mr-1.5 rounded bg-surface-2 border border-tint/[0.08] text-[11px] text-fg-2 hover:text-fg"
                            >
                              <Undo2 className="w-3 h-3" />
                              Undo
                            </button>
                          ) : row.undo?.undone ? (
                            <span className="mr-1.5 text-[11px] text-fg-3">Undone</span>
                          ) : row.undo?.reason ? (
                            <span className="mr-1.5 text-[11px] text-fg-4" title={row.undo.reason}>
                              Can’t undo
                            </span>
                          ) : null}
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
                      {undoRowId === row.id && row.undo?.undoable && (
                        <tr>
                          <td colSpan={6} className="p-3 bg-canvas">
                            <div className="space-y-2 max-w-2xl">
                              <div className="text-xs text-fg font-medium">{row.undo.label}</div>
                              {row.undo.turnsSendingBackOn && (
                                <div className="text-[11px] rounded-lg px-3 py-2 border bg-warning/10 border-warning/20 text-warning">
                                  This turns it back on, so it can send again.
                                </div>
                              )}
                              <p className="text-[11px] text-fg-3">
                                It only goes ahead if nothing has changed those settings since.
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <input
                                  type="text"
                                  value={undoTicket}
                                  onChange={(e) => setUndoTicket(e.target.value)}
                                  placeholder="Ticket ID"
                                  className="bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-1.5 text-xs text-fg placeholder:text-fg-3 outline-none"
                                />
                                <input
                                  type="text"
                                  value={undoReason}
                                  onChange={(e) => setUndoReason(e.target.value)}
                                  placeholder="Why are you undoing it? (optional)"
                                  className="sm:col-span-2 bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-1.5 text-xs text-fg placeholder:text-fg-3 outline-none"
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => submitUndo(row)}
                                  disabled={undoBusy}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-xs font-medium text-white"
                                >
                                  {undoBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
                                  Undo this change
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setUndoRowId(null)}
                                  className="px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg-2 hover:text-fg"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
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
