'use client';

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import React, { useState } from 'react';
import { OutreachLog } from '@/lib/email/types';
import { History, CheckCircle2, XCircle, RefreshCw, Mail, Shield, Download } from 'lucide-react';
import { Select } from '@/components/email/ui';

export interface SecurityAuditLog {
  id: string;
  actor_email: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  affected_count: number;
  ip_address: string | null;
  metadata?: Record<string, any>;
  created_at: string;
}

interface ActivityLogProps {
  logs: OutreachLog[];
  auditLogs?: SecurityAuditLog[];
  auditTableReady?: boolean;
  onRefresh: () => void;
  isRefreshing: boolean;
}

const ACTION_OPTIONS = [
  { value: 'all', label: 'All Activities' },
  { value: 'campaign.started', label: 'Campaign Started' },
  { value: 'campaign.paused', label: 'Campaign Paused' },
  { value: 'email_account.paused', label: 'Inbox Paused' },
  { value: 'email_account.resumed', label: 'Inbox Resumed' },
  { value: 'email_account.disconnected', label: 'Inbox Disconnected' },
  { value: 'blocklist.added', label: 'Blocklist Added' },
  { value: 'blocklist.removed', label: 'Blocklist Removed' },
  { value: 'auth.signout_all_devices', label: 'Signed Out All Devices' },
];

export function ActivityLog({
  logs,
  auditLogs = [],
  auditTableReady = true,
  onRefresh,
  isRefreshing,
}: ActivityLogProps) {
  const [subTab, setSubTab] = useState<'security' | 'outbound'>('security');
  const [actionFilter, setActionFilter] = useState('all');
  const { query: dateQuery } = useDateRange();

  const formatDate = (timestamp: number | string) => {
    return new Date(timestamp).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  const filteredAuditLogs =
    actionFilter === 'all'
      ? auditLogs
      : auditLogs.filter((entry) => entry.action === actionFilter);

  const handleExportCsv = () => {
    const params = new URLSearchParams(dateQuery);
    params.set('format', 'csv');
    if (actionFilter !== 'all') params.set('action', actionFilter);
    window.location.href = `/api/email/logs?${params.toString()}`;
  };

  return (
    <div className="rounded-xl border border-line bg-surface p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-line">
        <div>
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-brand" />
            <h2 className="text-base font-semibold text-fg tracking-tight">Workspace Audit & Activity Logs</h2>
          </div>
          <p className="text-xs text-fg-3 mt-1">
            Security events, workspace mutations, IP trail, and real-time outreach dispatch logs.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <DateRangePicker />
          <div className="inline-flex rounded-lg bg-surface-2 border border-line p-0.5 text-xs">
            <button
              onClick={() => setSubTab('security')}
              className={`px-3 py-1 rounded-md font-medium transition-colors inline-flex items-center gap-1.5 ${
                subTab === 'security' ? 'bg-blue-600 text-white' : 'text-fg-3 hover:text-fg'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              Security Audit ({auditLogs.length})
            </button>
            <button
              onClick={() => setSubTab('outbound')}
              className={`px-3 py-1 rounded-md font-medium transition-colors inline-flex items-center gap-1.5 ${
                subTab === 'outbound' ? 'bg-blue-600 text-white' : 'text-fg-3 hover:text-fg'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              Dispatch Logs ({logs.length})
            </button>
          </div>

          {subTab === 'security' && (
            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 text-fg text-xs transition-colors border border-line"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
          )}

          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 text-fg-2 text-xs transition-colors border border-line disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-brand' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {subTab === 'security' ? (
        <div className="mt-4 space-y-3">
          {!auditTableReady && (
            <div className="p-3 rounded-lg bg-warning/10 border border-amber-500/30 text-warning text-xs">
              Run <code className="font-mono">supabase/migrations/email/011_security_audit_logs.sql</code> in your Supabase SQL Editor to persist security audit events.
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <div className="w-56">
              <Select
                value={actionFilter}
                onValueChange={setActionFilter}
                options={ACTION_OPTIONS}
                placeholder="Filter activity..."
              />
            </div>
            <span className="text-[11px] text-fg-3 font-mono">
              Showing {filteredAuditLogs.length} events
            </span>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <div className="py-10 text-center text-fg-3 text-xs">
              <Shield className="h-6 w-6 mx-auto mb-2 opacity-40" />
              No security audit events recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-2 text-fg-3 border-b border-line text-[11px] r">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Timestamp</th>
                    <th className="px-4 py-2.5 font-medium">Activity</th>
                    <th className="px-4 py-2.5 font-medium">Actor</th>
                    <th className="px-4 py-2.5 font-medium">Resource</th>
                    <th className="px-4 py-2.5 font-medium">Affected</th>
                    <th className="px-4 py-2.5 font-medium">IP Address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredAuditLogs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-surface-2/60 transition-colors">
                      <td className="px-4 py-2.5 text-fg-3 whitespace-nowrap font-mono text-[11px]">
                        {formatDate(entry.created_at)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="px-2 py-0.5 rounded bg-blue-500/10 text-brand border border-blue-500/20 font-mono text-[11px]">
                          {entry.action}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-fg font-mono text-[11px]">
                        {entry.actor_email || 'system'}
                      </td>
                      <td className="px-4 py-2.5 text-fg-3 font-mono text-[11px]">
                        {entry.resource_type ? `${entry.resource_type}:${(entry.resource_id || '').slice(0, 8)}` : '-'}
                      </td>
                      <td className="px-4 py-2.5 text-fg-2 font-mono">{entry.affected_count ?? 1}</td>
                      <td className="px-4 py-2.5 text-fg-3 font-mono text-[11px]">
                        {entry.ip_address || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4">
          {logs.length === 0 ? (
            <div className="py-8 text-center text-fg-3 text-xs">
              <Mail className="h-6 w-6 mx-auto mb-2 opacity-40" />
              No dispatch activity recorded yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 rounded-xl bg-surface-2 border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {log.status === 'sent' ? (
                      <div className="p-1 rounded-lg bg-emerald-500/10 text-success shrink-0 mt-0.5">
                        <CheckCircle2 className="h-4 w-4" />
                      </div>
                    ) : (
                      <div className="p-1 rounded-lg bg-rose-500/10 text-danger shrink-0 mt-0.5">
                        <XCircle className="h-4 w-4" />
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-fg truncate">{log.subject}</span>
                        <span className="text-fg-3 text-[11px]">→</span>
                        <span className="font-mono text-brand text-[11px] truncate">{log.recipient}</span>
                      </div>

                      <div className="flex items-center gap-2 mt-1 text-[11px] text-fg-3 flex-wrap">
                        <span>
                          From: <strong className="text-fg-2">{log.sender_email}</strong>
                        </span>
                        <span>•</span>
                        <span>{formatDate(log.created_at)}</span>
                        {log.gmail_message_id && (
                          <>
                            <span>•</span>
                            <span className="font-mono text-success bg-canvas px-1.5 py-0.5 rounded border border-emerald-500/20">
                              ID: {log.gmail_message_id.substring(0, 16)}...
                            </span>
                          </>
                        )}
                      </div>

                      {log.error_message && (
                        <p className="text-danger text-[11px] mt-1 font-mono">Error: {log.error_message}</p>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 flex items-center gap-2 sm:self-center">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11.5px] font-medium r ${
                        log.status === 'sent'
                          ? 'bg-emerald-500/10 text-success border border-emerald-500/30'
                          : 'bg-rose-500/10 text-danger border border-rose-500/30'
                      }`}
                    >
                      {log.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
