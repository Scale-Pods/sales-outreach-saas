'use client';

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import React, { useCallback, useEffect, useState } from 'react';
import { Download, History, RefreshCw, Search, X } from 'lucide-react';
import type { WorkspaceAuditLogRow } from '@/lib/email/workspace-audit';
import { FieldSelect } from '@/components/email/ui/FieldSelect';

const ACTIVITY_OPTIONS = [
  { value: 'all', label: 'All activity types' },
  { value: 'lead_gen.search', label: 'Lead Discovery Search' },
  { value: 'lead_gen.save_to_campaign', label: 'Lead Discovery Save' },
  { value: 'campaign.create', label: 'Campaign Created' },
  { value: 'campaign.update', label: 'Campaign Updated' },
  { value: 'leads.import', label: 'Leads Imported' },
  { value: 'inbox.update', label: 'Inbox Updated' },
  { value: 'blocklist.update', label: 'Blocklist Updated' },
  { value: 'webhook.delivery', label: 'Webhook Delivery' },
  { value: 'api_key.read', label: 'API Key Accessed' },
];

function formatTimestamp(ts: string): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return ts;
  }
}

export function WorkspaceAuditLogsView() {
  const [activityType, setActivityType] = useState('all');
  const [search, setSearch] = useState('');
  const { query: dateQuery } = useDateRange();
  const [logs, setLogs] = useState<WorkspaceAuditLogRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [tableReady, setTableReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRow, setSelectedRow] = useState<WorkspaceAuditLogRow | null>(null);

  const fetchLogs = useCallback(
    async (cursor?: string | null, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const qs = new URLSearchParams({ limit: '50' });
        if (activityType && activityType !== 'all') qs.set('activity_type', activityType);
        if (search.trim()) qs.set('search', search.trim());
        if (cursor) qs.set('cursor', cursor);
        new URLSearchParams(dateQuery).forEach((v, k) => qs.set(k, v));

        const res = await fetch(`/api/email/audit-logs?${qs.toString()}`, { cache: 'no-store' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.ok) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }

        setTableReady(json.tableReady !== false);
        setLogs((prev) => (append ? [...prev, ...(json.logs || [])] : json.logs || []));
        setNextCursor(json.nextCursor || null);
      } catch (err: any) {
        setError(err?.message || 'Failed to load audit logs');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activityType, search, dateQuery]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchLogs(null, false);
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchLogs]);

  const handleExportCsv = () => {
    const qs = new URLSearchParams(dateQuery);
    qs.set('format', 'csv');
    if (activityType && activityType !== 'all') qs.set('activity_type', activityType);
    if (search.trim()) qs.set('search', search.trim());
    window.location.assign(`/api/email/audit-logs?${qs.toString()}`);
  };

  return (
    <div className="space-y-4 min-w-0">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h2 className="text-base font-semibold text-fg tracking-tight">Audit Logs</h2>
          <DateRangePicker align="start" />
          <FieldSelect
            aria-label="Filter by activity type"
            value={activityType}
            onChange={(e) => setActivityType(e.target.value)}
            className="rounded-lg bg-surface-2 border border-tint/[0.08] px-3 py-1.5 text-xs text-fg truncate pr-8 focus:outline-none focus:border-brand/60"
          >
            {ACTIVITY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </FieldSelect>

          <div className="relative min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user, IP, ID..."
              className="w-full rounded-lg bg-surface border border-tint/[0.08] pl-8 pr-3 py-1.5 text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand/60"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fetchLogs(null, false)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-tint/20 px-3 py-1.5 text-xs text-fg transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover px-3 py-1.5 text-xs font-medium text-white transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>
        </div>
      </div>

      {!tableReady && (
        <div className="rounded-lg bg-warning/10 border border-transparent px-3.5 py-2.5 text-xs text-warning">
          Workspace audit log table (migration 045) is pending application; new events will appear once applied.
        </div>
      )}

      {error && (
        <div className="rounded-lg bg-danger/10 border border-transparent px-3.5 py-2.5 text-xs text-danger">
          {error}
        </div>
      )}

      {/* Audit Table */}
      <div className="border-t border-tint/[0.08] min-w-0">
        {loading && logs.length === 0 ? (
          <div className="py-10 text-center text-xs text-fg-3">Loading workspace audit logs...</div>
        ) : logs.length === 0 ? (
          <div className="px-2 py-10 text-center space-y-2">
            <History className="w-7 h-7 text-fg-4 mx-auto" />
            <div className="text-xs font-medium text-fg-2">No audit events found</div>
            <div className="text-xs text-fg-3">
              Actions like Lead Discovery searches, campaign updates, and lead imports appear here.
            </div>
          </div>
        ) : (
          <div className="w-full max-w-full overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-tint/[0.08] text-[11.5px] font-medium text-fg-3">
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap">TIMESTAMP</th>
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap">ACTIVITY TYPE</th>
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap">IP ADDRESS</th>
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap">CAMPAIGN ID</th>
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap">LIST ID</th>
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap">WEBHOOK ID</th>
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap">API KEY ID</th>
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap">DETAILS</th>
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap">USER NAME</th>
                  <th className="py-2.5 px-3 first:pl-0 whitespace-nowrap text-right">AFFECTED COUNT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tint/[0.06]">
                {logs.map((row) => (
                  <tr key={row.id} className="hover:bg-tint/[0.02]">
                    <td className="py-2.5 pr-3 font-mono text-fg-3 whitespace-nowrap tabular-nums">
                      {formatTimestamp(row.created_at)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] font-mono text-[11px] text-fg">
                        {row.activity_type}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-fg-3 whitespace-nowrap tabular-nums">
                      {row.ip_address || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-fg-3 whitespace-nowrap max-w-[140px] truncate">
                      {row.campaign_id || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-fg-3 whitespace-nowrap max-w-[140px] truncate">
                      {row.list_id || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-fg-3 whitespace-nowrap max-w-[140px] truncate">
                      {row.webhook_id || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-fg-3 whitespace-nowrap max-w-[140px] truncate">
                      {row.api_key_id || '—'}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedRow(row)}
                        className="text-[11px] font-mono text-brand hover:underline"
                      >
                        Inspect JSON
                      </button>
                    </td>
                    <td className="py-2.5 px-3 text-fg-2 whitespace-nowrap max-w-[160px] truncate">
                      {row.user_name || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-fg whitespace-nowrap text-right tabular-nums">
                      {row.affected_count ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {nextCursor && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => fetchLogs(nextCursor, true)}
            disabled={loadingMore}
            className="rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-tint/20 px-4 py-2 text-xs text-fg transition-colors"
          >
            {loadingMore ? 'Loading...' : 'Load more'}
          </button>
        </div>
      )}

      {/* Details Drawer / Modal */}
      {selectedRow && (
        <div className="fixed inset-0 z-50 bg-scrim flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl bg-surface border border-tint/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-tint/[0.08] pb-2.5">
              <div className="text-xs font-semibold text-fg font-mono">{selectedRow.activity_type}</div>
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                className="text-fg-3 hover:text-fg p-1"
                aria-label="Close details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="max-h-80 overflow-auto rounded-lg bg-canvas border border-tint/[0.08] p-3 text-[11px] font-mono text-fg-2">
              {JSON.stringify(selectedRow.details || {}, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
