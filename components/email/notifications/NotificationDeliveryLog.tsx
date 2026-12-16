'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  History,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Select, SkeletonBlock } from '@/components/email/ui';

export interface DeliveryLogRow {
  id: string;
  created_at: string;
  campaign_id: string | null;
  campaign_name: string | null;
  lead_email: string | null;
  thread_id: string | null;
  message_id: string | null;
  category: string;
  recipient_email: string;
  status: string;
  provider: string | null;
  attempts: number;
  last_error: string | null;
  sent_at: string | null;
  open_thread_url: string | null;
}

function DeliveryStatusBadge({ status }: { status: string }) {
  const s = (status || '').toLowerCase();
  if (s === 'sent') {
    return (
      <Badge variant="outline" className="gap-1 border-emerald-500/35 bg-emerald-500/10 text-success">
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        <span>Sent</span>
      </Badge>
    );
  }
  if (s === 'failed') {
    return (
      <Badge variant="outline" className="gap-1 border-rose-500/40 bg-rose-500/15 text-danger">
        <AlertCircle className="w-3 h-3 shrink-0" />
        <span>Failed</span>
      </Badge>
    );
  }
  if (s === 'throttled') {
    return (
      <Badge variant="outline" className="gap-1 border-amber-500/35 bg-amber-500/10 text-warning">
        <Clock className="w-3 h-3 shrink-0" />
        <span>Throttled</span>
      </Badge>
    );
  }
  if (s === 'ambiguous') {
    return (
      <Badge variant="outline" className="gap-1 border-amber-500/35 bg-amber-500/10 text-warning">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span>Ambiguous</span>
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1 border-line bg-surface-2 text-fg-3">
      <Clock className="w-3 h-3 shrink-0" />
      <span className="capitalize">{status || 'Skipped'}</span>
    </Badge>
  );
}

function formatCompactTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

const DeliveryRowMemo = React.memo(function DeliveryRowMemo({
  row,
  retryingId,
  onRetry,
}: {
  row: DeliveryLogRow;
  retryingId: string | null;
  onRetry: (id: string) => void;
}) {
  return (
    <TableRow className="border-line hover:bg-surface-2/50">
      <TableCell
        title={new Date(row.created_at).toLocaleString()}
        className="text-xs text-fg-3 whitespace-nowrap font-mono tabular-nums px-2.5 py-2.5"
      >
        {formatCompactTimestamp(row.created_at)}
      </TableCell>
      <TableCell className="text-xs text-fg max-w-[130px] truncate px-2.5 py-2.5">
        {row.campaign_name || '—'}
      </TableCell>
      <TableCell className="text-xs text-fg-2 font-mono max-w-[140px] truncate px-2.5 py-2.5">
        {row.lead_email || '—'}
      </TableCell>
      <TableCell className="text-xs text-fg-2 capitalize px-2.5 py-2.5 whitespace-nowrap">
        {row.category}
      </TableCell>
      <TableCell className="text-xs text-fg font-mono max-w-[140px] truncate px-2.5 py-2.5">
        {row.recipient_email}
      </TableCell>
      <TableCell className="px-2.5 py-2.5">
        <div className="space-y-1">
          <DeliveryStatusBadge status={row.status} />
          {row.last_error && (
            <p className="text-[11px] text-danger max-w-[180px] truncate" title={row.last_error}>
              {row.last_error}
            </p>
          )}
        </div>
      </TableCell>
      <TableCell className="text-xs text-fg-3 font-mono px-2.5 py-2.5 whitespace-nowrap">
        {row.provider || '—'}
      </TableCell>
      <TableCell className="text-right px-2.5 py-2.5 whitespace-nowrap">
        <div className="inline-flex items-center justify-end gap-1.5">
          {row.status === 'failed' && (
            <button
              type="button"
              disabled={retryingId === row.id}
              onClick={() => onRetry(row.id)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-blue-500/35 bg-blue-600/15 hover:bg-blue-600/25 text-[11px] font-medium text-brand disabled:opacity-50"
            >
              <RotateCcw className={`w-3 h-3 ${retryingId === row.id ? 'animate-spin' : ''}`} />
              <span>{retryingId === row.id ? 'Retrying...' : 'Retry'}</span>
            </button>
          )}
          {row.open_thread_url ? (
            <Link
              href={row.open_thread_url}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-line bg-surface-2 hover:border-blue-500/40 text-[11px] font-medium text-fg"
            >
              <span>Thread</span>
              <ExternalLink className="w-3 h-3" />
            </Link>
          ) : (
            <span className="text-[11px] text-fg-3">—</span>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
});

export interface NotificationDeliveryLogProps {
  refreshTrigger?: number;
}

export function NotificationDeliveryLog({ refreshTrigger = 0 }: NotificationDeliveryLogProps) {
  const pageSize = 10;
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [campaignFilter, setCampaignFilter] = useState('all');

  const [rows, setRows] = useState<DeliveryLogRow[]>([]);
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string }>>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const loadDeliveries = useCallback(async () => {
    try {
      setIsLoading(true);
      setErrorMsg(null);
      const sp = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        status: statusFilter,
        campaignId: campaignFilter,
      });
      const res = await fetch(`/api/email/notifications/deliveries?${sp.toString()}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Could not load delivery log');
      }
      setRows(Array.isArray(data.deliveries) ? data.deliveries : []);
      setTotal(Number(data.total || 0));
      if (Array.isArray(data.campaigns)) setCampaigns(data.campaigns);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed loading delivery log');
    } finally {
      setIsLoading(false);
    }
  }, [page, statusFilter, campaignFilter]);

  useEffect(() => {
    loadDeliveries();
  }, [loadDeliveries, refreshTrigger]);

  const handleRetry = async (deliveryId: string) => {
    setRetryingId(deliveryId);
    try {
      const res = await fetch('/api/email/notifications/deliveries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delivery_id: deliveryId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        toast.error(data?.error || 'Retry failed');
        return;
      }
      if (data.delivered) {
        toast.success(`Delivered via ${data.provider || 'mailer'}`);
      } else {
        toast.error(data.error || 'Delivery attempt failed again');
      }
      await loadDeliveries();
    } catch {
      toast.error('Network error retrying delivery');
    } finally {
      setRetryingId(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const fromIdx = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const toIdx = Math.min(total, page * pageSize);

  return (
    <div className="rounded-xl border border-line bg-surface p-5 space-y-4 min-w-0">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-line pb-3.5">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-semibold text-fg">Notification Delivery Log</h3>
          </div>
          <p className="text-xs text-fg-3">
            Every alert we sent, whether it arrived, and why it failed if it didn't. Resend a failed one with one click.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="w-40">
            <Select
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'sent', label: 'Sent' },
                { value: 'failed', label: 'Failed' },
                { value: 'throttled', label: 'Throttled' },
                { value: 'skipped', label: 'Skipped' },
                { value: 'ambiguous', label: 'Ambiguous' },
              ]}
            />
          </div>
          <div className="w-48">
            <Select
              value={campaignFilter}
              onValueChange={(v) => {
                setCampaignFilter(v);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'All campaigns' },
                ...campaigns.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={() => loadDeliveries()}
            aria-label="Refresh delivery log"
            className="p-2 rounded-lg border border-line bg-surface-2 hover:border-blue-500/40 text-fg-2 hover:text-fg disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-danger flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2" aria-busy="true">
          <SkeletonBlock className="h-10 w-full rounded-lg" />
          <SkeletonBlock className="h-10 w-full rounded-lg" />
          <SkeletonBlock className="h-10 w-full rounded-lg" />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-canvas p-7 text-center space-y-2">
          <History className="w-5 h-5 text-fg-3 mx-auto" />
          <p className="text-xs font-medium text-fg">No alert deliveries match these filters</p>
          <p className="text-[11px] text-fg-3 max-w-md mx-auto">
            Whenever an inbound reply triggers an alert or you run Send Test, every attempt, provider, and error reason appears here.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block w-full max-w-full overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-line hover:bg-transparent">
                  <TableHead className="text-[11px] text-fg-3 px-2.5">Time</TableHead>
                  <TableHead className="text-[11px] text-fg-3 px-2.5">Campaign</TableHead>
                  <TableHead className="text-[11px] text-fg-3 px-2.5">Lead</TableHead>
                  <TableHead className="text-[11px] text-fg-3 px-2.5">Category</TableHead>
                  <TableHead className="text-[11px] text-fg-3 px-2.5">Recipient</TableHead>
                  <TableHead className="text-[11px] text-fg-3 px-2.5">Status</TableHead>
                  <TableHead className="text-[11px] text-fg-3 px-2.5">Provider</TableHead>
                  <TableHead className="text-[11px] text-fg-3 px-2.5 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <DeliveryRowMemo
                    key={row.id}
                    row={row}
                    retryingId={retryingId}
                    onRetry={handleRetry}
                  />
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Mobile card layout */}
          <div className="md:hidden space-y-2.5">
            {rows.map((row) => (
              <div
                key={row.id}
                className="rounded-xl border border-line bg-canvas p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-mono text-fg truncate">
                      {row.recipient_email}
                    </div>
                    <div className="text-[11px] text-fg-3 truncate">
                      {row.campaign_name || 'Workspace Alert'} · <span className="capitalize">{row.category}</span>
                    </div>
                  </div>
                  <DeliveryStatusBadge status={row.status} />
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] text-fg-3">
                  <div className="truncate">
                    <span className="text-fg-3">Lead: </span>
                    <span className="font-mono text-fg-2">{row.lead_email || '—'}</span>
                  </div>
                  <div className="truncate text-right">
                    <span className="text-fg-3">Provider: </span>
                    <span className="font-mono text-fg-2">{row.provider || '—'}</span>
                  </div>
                </div>

                {row.last_error && (
                  <p className="text-[11px] text-danger bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                    {row.last_error}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-line">
                  <span className="text-[11px] font-mono text-fg-3 tabular-nums">
                    {new Date(row.created_at).toLocaleString()}
                  </span>
                  <div className="flex items-center gap-2">
                    {row.status === 'failed' && (
                      <button
                        type="button"
                        disabled={retryingId === row.id}
                        onClick={() => handleRetry(row.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-500/35 bg-blue-600/15 text-[11px] font-medium text-brand disabled:opacity-50"
                      >
                        <RotateCcw className={`w-3 h-3 ${retryingId === row.id ? 'animate-spin' : ''}`} />
                        <span>Retry</span>
                      </button>
                    )}
                    {row.open_thread_url && (
                      <Link
                        href={row.open_thread_url}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line bg-surface-2 text-[11px] font-medium text-fg"
                      >
                        <span>Open thread</span>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line text-xs text-fg-3">
            <span className="tabular-nums font-mono text-[11px]">
              {fromIdx}–{toIdx} of {total}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line bg-surface-2 text-fg-2 hover:text-fg disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <span className="px-2 text-[11px] font-mono tabular-nums">
                Page {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line bg-surface-2 text-fg-2 hover:text-fg disabled:opacity-40"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
