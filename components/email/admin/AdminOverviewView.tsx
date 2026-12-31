'use client';

import { PagedItems } from '@/components/ui/pager';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Mail,
  RefreshCw,
  Search,
} from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';
import { InfoHoverCard } from '@/components/email/ui/InfoHoverCard';
import { AdminAttentionPanel } from './AdminAttentionPanel';
import { ChannelSwitch } from '@/components/admin/portal/channel-switch';
import { AdminGlobalSearch } from './AdminGlobalSearch';

interface PlatformDailyMetrics {
  metric_date: string;
  total_users: number;
  total_workspaces: number;
  active_subs_inr: number;
  active_subs_usd: number;
  mrr_inr_paise: number;
  mrr_usd_cents: number;
  test_prices?: boolean;
  connected_inboxes: number;
  emails_sent_24h: number;
  bounce_rate_24h: number;
  updated_at: string;
}

interface WorkerHeartbeat {
  worker_name: string;
  last_seen_at: string | null;
  status: string;
  version: string | null;
  metadata: Record<string, unknown> | null;
  health: 'healthy' | 'stale' | 'error';
}

interface WorkspaceDirectoryRow {
  id: string;
  name: string;
  owner_id: string;
  owner_email: string;
  owner_name: string;
  created_at: string;
  plan_slug: string;
  subscription_status: string;
  razorpay_subscription_id: string | null;
  current_period_end: string | null;
  cancel_at_cycle_end: boolean;
  billing_country: string;
  inboxes_total: number;
  inboxes_connected: number;
  inboxes_needs_reconnect: number;
  error_count_24h?: number;
  credits_available?: number | null;
  credits_allowance?: number | null;
  credits_used_month?: number;
  last_error_at?: string | null;
}

interface RecentErrorRow {
  id: string;
  workspace_id: string | null;
  workspace_name: string;
  source: string;
  route: string | null;
  status_code: number | null;
  error_code: string | null;
  message: string;
  created_at: string;
}

type DirectoryFilter = 'all' | 'active_paid' | 'free' | 'has_errors';

interface AdminOverviewViewProps {
  directoryOnly?: boolean;
}

function formatInr(paise: number): string {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatUsd(cents: number): string {
  return `$${(Number(cents || 0) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Invalid date';
  return d.toLocaleString('en-IN', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function AdminOverviewView({ directoryOnly = false }: AdminOverviewViewProps) {
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshingRollup, setRefreshingRollup] = useState(false);
  const [sendingSamples, setSendingSamples] = useState(false);
  const [samplesNote, setSamplesNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<PlatformDailyMetrics | null>(null);
  const [heartbeats, setHeartbeats] = useState<WorkerHeartbeat[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceDirectoryRow[]>([]);
  const [recentErrors, setRecentErrors] = useState<RecentErrorRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<DirectoryFilter>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadOverview = useCallback(async (q: string) => {
    try {
      setLoading(true);
      setError(null);
      const url = q
        ? `/api/email/admin/overview?q=${encodeURIComponent(q)}`
        : '/api/email/admin/overview';
      const res = await fetch(url, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Failed to load admin overview (${res.status})`);
      }
      setMetrics(data.metrics || null);
      setHeartbeats(data.heartbeats || []);
      setWorkspaces(data.workspaces || []);
      setRecentErrors(data.recent_errors || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load admin overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview(activeQuery);
  }, [activeQuery, loadOverview]);

  const handleRefreshRollup = async () => {
    try {
      setRefreshingRollup(true);
      setError(null);
      const res = await fetch('/api/email/admin/metrics/refresh', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to refresh metrics rollup');
      }
      if (data.metrics) setMetrics(data.metrics);
    } catch (err: any) {
      setError(err?.message || 'Failed to refresh metrics rollup');
    } finally {
      setRefreshingRollup(false);
    }
  };

  // Sends one "[Sample]" copy of every ScalePods e-mail to the signed-in admin's own address.
  const handleSendSamples = async () => {
    try {
      setSendingSamples(true);
      setSamplesNote(null);
      setError(null);
      const res = await fetch('/api/email/admin/samples', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not send the sample e-mails');
      }
      const failed = (data.results || []).filter((r: any) => !r.sent).map((r: any) => r.label);
      setSamplesNote(
        `Sent ${data.sent} of ${data.total} sample e-mails to ${data.to}.` +
          (failed.length ? ` Not sent: ${failed.join(', ')}.` : '')
      );
    } catch (err: any) {
      setError(err?.message || 'Could not send the sample e-mails');
    } finally {
      setSendingSamples(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveQuery(searchInput.trim());
  };

  const copyId = (id: string) => {
    navigator.clipboard?.writeText(id).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  };

  const filteredWorkspaces = workspaces.filter((ws) => {
    const isPaidActive =
      ws.subscription_status === 'active' ||
      (ws.plan_slug !== 'free' && ws.subscription_status !== 'free');
    if (statusFilter === 'active_paid') return isPaidActive;
    if (statusFilter === 'free') return !isPaidActive;
    if (statusFilter === 'has_errors') return Number(ws.error_count_24h || 0) > 0;
    return true;
  });

  const filterCounts = {
    all: workspaces.length,
    active_paid: workspaces.filter(
      (ws) =>
        ws.subscription_status === 'active' ||
        (ws.plan_slug !== 'free' && ws.subscription_status !== 'free')
    ).length,
    free: workspaces.filter(
      (ws) =>
        ws.subscription_status === 'free' && ws.plan_slug === 'free'
    ).length,
    has_errors: workspaces.filter((ws) => Number(ws.error_count_24h || 0) > 0).length,
  };

  return (
    <div className="space-y-6 min-w-0">
      {!directoryOnly && <ChannelSwitch active="email" />}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-lg font-semibold text-fg tracking-tight truncate">
              {directoryOnly ? 'Workspace Directory' : 'Platform Overview'}
            </h1>
            <InfoHoverCard
              title="Phase 1 Ops Overview"
              description="Metrics are served from ops.platform_daily_metrics and inspected via AAL2-gated service_role wrappers."
            />
          </div>
          <p className="text-xs text-fg-3 truncate">
            {directoryOnly
              ? 'Search tenants by workspace name, UUID, owner email, or Razorpay subscription ID.'
              : 'Rollup KPIs, live background worker heartbeats, and searchable workspace directory.'}
          </p>
        </div>

        {!directoryOnly && (
          <div className="flex items-center gap-2.5 shrink-0">
            {metrics?.updated_at && (
              <span className="text-[11px] text-fg-3 tabular-nums hidden md:inline">
                Updated {formatTimestamp(metrics.updated_at)}
              </span>
            )}
            <button
              type="button"
              onClick={handleRefreshRollup}
              disabled={refreshingRollup}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-xs font-medium text-white transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingRollup ? 'animate-spin' : ''}`} />
              Refresh Rollup
            </button>
            <InfoDot label="Refresh rollup">The totals below are worked out once and kept for up to 10 minutes. This works them out again now.</InfoDot>
            <button
              type="button"
              onClick={handleSendSamples}
              disabled={sendingSamples}
              title="Sends one [Sample] copy of each ScalePods e-mail to your own address"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-2 border border-line hover:border-brand/50 disabled:opacity-50 text-xs font-medium text-fg transition-colors"
            >
              <Mail className={`w-3.5 h-3.5 text-brand ${sendingSamples ? 'animate-pulse' : ''}`} />
              {sendingSamples ? 'Sending…' : 'Email me samples'}
            </button>
          </div>
        )}
      </div>

      {samplesNote && (
        <div className="bg-surface border border-success/40 text-fg-2 text-xs rounded-lg px-4 py-3">{samplesNote}</div>
      )}

      {error && (
        <div className="bg-danger/10 border border-danger/20 text-danger text-xs rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      {!directoryOnly && <AdminGlobalSearch />}

      {!directoryOnly && (
        <>
          {/* KPI Strip */}
          {loading && !metrics ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-2.5 animate-pulse"
                >
                  <div className="h-3 w-20 bg-surface-2 rounded" />
                  <div className="h-6 w-16 bg-surface-2 rounded" />
                  <div className="h-2.5 w-24 bg-surface-2 rounded" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="text-[11px] text-fg-3">Total Users<InfoDot label="Total Users">Logins that exist on the platform, and the number of client workspaces.</InfoDot></div>
              <div className="text-xl font-semibold text-fg tabular-nums">
                {metrics ? metrics.total_users.toLocaleString() : '—'}
              </div>
              <div className="text-[11px] text-fg-3 tabular-nums truncate">
                {metrics ? `${metrics.total_workspaces.toLocaleString()} workspaces` : 'Rollup pending'}
              </div>
            </div>

            <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="text-[11px] text-fg-3">Active Subscriptions<InfoDot label="Active Subscriptions">Paid subscriptions that are active or being charged, split by rupee and dollar billing.</InfoDot></div>
              <div className="text-xl font-semibold text-fg tabular-nums">
                {metrics
                  ? (metrics.active_subs_inr + metrics.active_subs_usd).toLocaleString()
                  : '—'}
              </div>
              <div className="text-[11px] text-fg-3 tabular-nums truncate">
                {metrics
                  ? `${metrics.active_subs_inr} INR · ${metrics.active_subs_usd} USD`
                  : 'INR / USD split'}
              </div>
            </div>

            <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[11px] text-fg-3 truncate">MRR (INR)</span>
                <InfoHoverCard
                  title="INR Subscriptions MRR"
                  description="What active rupee subscriptions pay each month: the newest paid invoice for the plan, or the plan's checkout price before the first invoice."
                />
              </div>
              <div className="text-xl font-semibold text-fg tabular-nums">
                {metrics && metrics.mrr_inr_paise != null ? formatInr(metrics.mrr_inr_paise) : '—'}
              </div>
              <div className="text-[11px] text-fg-3 tabular-nums truncate">
                {metrics ? `${metrics.active_subs_inr} active INR subs${metrics.test_prices ? ' · test prices are on' : ''}` : ''}
              </div>
            </div>

            <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[11px] text-fg-3 truncate">MRR (USD)</span>
                <InfoHoverCard
                  title="USD Subscriptions MRR"
                  description="Monthly value of active subscriptions invoiced in dollars, counted apart from rupees."
                />
              </div>
              <div className="text-xl font-semibold text-fg tabular-nums">
                {metrics && metrics.mrr_usd_cents != null ? formatUsd(metrics.mrr_usd_cents) : '—'}
              </div>
              <div className="text-[11px] text-fg-3 tabular-nums truncate">
                {metrics ? `${metrics.active_subs_usd} active USD subs` : ''}
              </div>
            </div>

            <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="text-[11px] text-fg-3">24h Emails Sent<InfoDot label="24h Emails Sent">E-mails sent by all clients in the last 24 hours. Connected inboxes are mailboxes that are signed in and turned on.</InfoDot></div>
              <div className="text-xl font-semibold text-fg tabular-nums">
                {metrics ? metrics.emails_sent_24h.toLocaleString() : '—'}
              </div>
              <div className="text-[11px] text-fg-3 tabular-nums truncate">
                {metrics ? `${metrics.connected_inboxes} connected inboxes` : ''}
              </div>
            </div>

            <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="text-[11px] text-fg-3">Global Bounce Rate (24h)<InfoDot label="Global Bounce Rate (24h)">Share of e-mails in the last 24 hours that the receiving mail server rejected.</InfoDot></div>
              <div className="text-xl font-semibold text-fg tabular-nums">
                {metrics ? `${Number(metrics.bounce_rate_24h || 0).toFixed(2)}%` : '—'}
              </div>
              <div className="text-[11px] text-fg-3 tabular-nums truncate">
                From ops.send_attempts
              </div>
            </div>
            </div>
          )}

          <AdminAttentionPanel />

          {/* Live Worker Heartbeat Strip */}
          <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <Activity className="w-4 h-4 text-fg-3 shrink-0" />
                <h2 className="text-xs font-semibold text-fg truncate">
                  Worker Heartbeats
                  <InfoDot label="Worker heartbeats">The background jobs that send and read e-mail. Each reports when it last ran. Stale means not for 30 minutes.</InfoDot>
                </h2>
              </div>
              <span className="text-[11px] text-fg-3 tabular-nums shrink-0">
                Stale threshold: 30m
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {heartbeats.map((hb) => {
                const isHealthy = hb.health === 'healthy';
                const isError = hb.health === 'error';
                return (
                  <div
                    key={hb.worker_name}
                    className="bg-surface-2 border border-tint/[0.08] rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 min-w-0"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isHealthy ? (
                        <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                      ) : isError ? (
                        <AlertTriangle className="w-4 h-4 text-danger shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-warning shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-mono text-fg truncate">
                          {hb.worker_name}
                        </div>
                        <div className="text-[11px] text-fg-3 tabular-nums truncate">
                          {formatTimestamp(hb.last_seen_at)}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border shrink-0 ${
                        isHealthy
                          ? 'bg-success/10 text-success border-success/20'
                          : isError
                          ? 'bg-danger/10 text-danger border-danger/20'
                          : 'bg-warning/10 text-warning border-warning/20'
                      }`}
                    >
                      {hb.health}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Recent ops.error_events Strip (Direct Workspace Error Jump) */}
          {recentErrors.length > 0 && (
            <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertOctagon className="w-4 h-4 text-danger shrink-0" />
                  <h2 className="text-xs font-semibold text-fg truncate">
                    Recent Error Events (24h · {recentErrors.length})
                    <InfoDot label="Recent errors">The newest errors across clients. Click one to open that account's errors.</InfoDot>
                  </h2>
                </div>
                <span className="text-[11px] text-fg-3 shrink-0">
                  Click any event to inspect workspace errors
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {recentErrors.slice(0, 6).map((ev) => {
                  const inner = (
                    <div className="flex items-start justify-between gap-2.5 min-w-0">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-danger/10 text-danger border border-danger/20 shrink-0">
                            {ev.source} {ev.status_code ?? ''}
                          </span>
                          <span className="text-xs font-medium text-fg truncate">
                            {ev.workspace_name}
                          </span>
                        </div>
                        <div className="text-[11px] text-fg-3 truncate">{ev.message}</div>
                      </div>
                      <ArrowUpRight className="w-3.5 h-3.5 text-fg-3 shrink-0 mt-0.5" />
                    </div>
                  );
                  return ev.workspace_id ? (
                    <Link
                      key={ev.id}
                      href={`/admin/email/workspaces/${ev.workspace_id}?tab=errors`}
                      className="bg-surface-2 hover:border-danger/40 border border-tint/[0.08] rounded-lg px-3 py-2.5 transition-colors min-w-0 block"
                    >
                      {inner}
                    </Link>
                  ) : (
                    <div
                      key={ev.id}
                      className="bg-surface-2 border border-tint/[0.08] rounded-lg px-3 py-2.5 min-w-0"
                    >
                      {inner}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* Searchable Workspace Directory */}
      <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-4 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 min-w-0">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <h2 className="text-sm font-semibold text-fg truncate">
              Workspaces ({filteredWorkspaces.length})
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${filterCounts.all})` },
                  { id: 'active_paid', label: `Active Paid (${filterCounts.active_paid})` },
                  { id: 'free', label: `Free (${filterCounts.free})` },
                  { id: 'has_errors', label: `Has Errors (${filterCounts.has_errors})` },
                ] as Array<{ id: DirectoryFilter; label: string }>
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors tabular-nums ${
                    statusFilter === pill.id
                      ? 'bg-brand-solid text-white border-brand/40'
                      : 'bg-surface-2 text-fg-3 border-tint/[0.08] hover:text-fg'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 w-full lg:w-auto min-w-0">
            <div className="relative flex-1 sm:w-80 min-w-0">
              <Search className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search name, workspace ID, mailbox email or sub_..."
                className="w-full bg-surface-2 border border-tint/[0.08] focus:border-brand rounded-lg pl-8 pr-3 py-1.5 text-xs text-fg placeholder:text-fg-3 outline-none"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-xs font-medium text-fg transition-colors shrink-0"
            >
              Search
            </button>
          </form>
        </div>

        <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] font-medium text-fg-3">
                <th className="py-2.5 px-3 whitespace-nowrap">Workspace</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Owner Email</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Plan / Status<InfoDot label="Plan / Status">Their plan and the state of the subscription. Halted means payment failed.</InfoDot></th>
                <th className="py-2.5 px-3 whitespace-nowrap">Errors (24h)<InfoDot label="Errors (24h)">Errors the app recorded for them in the last 24 hours.</InfoDot></th>
                <th className="py-2.5 px-3 whitespace-nowrap">Country</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Inboxes<InfoDot label="Inboxes">Mailboxes connected out of mailboxes added. Reconnect means a sign-in has expired.</InfoDot></th>
                <th className="py-2.5 px-3 whitespace-nowrap">Credits used / left<InfoDot label="Credits used / left">Credits spent this month, then what is left of the monthly allowance. 1 credit is $0.01.</InfoDot></th>
                <th className="py-2.5 px-3 whitespace-nowrap">Razorpay Sub ID<InfoDot label="Razorpay Sub ID">The subscription number in Razorpay, for looking it up there.</InfoDot></th>
                <th className="py-2.5 px-3 whitespace-nowrap">Created</th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tint/[0.06]">
              {loading ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    {Array.from({ length: 10 }).map((__, colIdx) => (
                      <td key={colIdx} className="py-3 px-3">
                        <div className="h-3.5 w-20 bg-surface-2 rounded" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : filteredWorkspaces.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-fg-3">
                    No matching workspaces found.
                  </td>
                </tr>
              ) : (
                <PagedItems size={15} cols={9}>{filteredWorkspaces.map((ws) => (
                  <tr key={ws.id} className="hover:bg-tint/[0.02] transition-colors">
                    <td className="py-2.5 px-3 max-w-[230px]">
                      <div className="font-medium text-fg truncate">{ws.name}</div>
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="text-[11px] font-mono text-fg-3 truncate">{ws.id}</span>
                        <button
                          type="button"
                          onClick={() => copyId(ws.id)}
                          title="Copy workspace ID"
                          className="text-fg-3 hover:text-fg shrink-0 p-0.5"
                        >
                          {copiedId === ws.id ? (
                            <Check className="w-3 h-3 text-success" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 max-w-[200px]">
                      <div className="text-fg-2 truncate">{ws.owner_email || '—'}</div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] font-mono text-[11px] text-fg">
                        <span>{ws.plan_slug}</span>
                        <span className="text-fg-3">·</span>
                        <span
                          className={
                            ws.subscription_status === 'active'
                              ? 'text-success'
                              : ws.subscription_status === 'halted'
                              ? 'text-danger'
                              : 'text-fg-3'
                          }
                        >
                          {ws.subscription_status}
                        </span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                      {Number(ws.error_count_24h || 0) > 0 ? (
                        <Link
                          href={`/admin/email/workspaces/${ws.id}?tab=errors`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-danger/10 text-danger border border-danger/20 font-mono text-[11px] hover:bg-danger/20 transition-colors"
                        >
                          {ws.error_count_24h}
                        </Link>
                      ) : (
                        <span className="text-fg-3 font-mono text-[11px]">0</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-fg-2 whitespace-nowrap">
                      {ws.billing_country}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                      <span className="text-fg">
                        {ws.inboxes_connected}/{ws.inboxes_total}
                      </span>
                      {ws.inboxes_needs_reconnect > 0 && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-warning/10 text-warning border border-warning/20">
                          {ws.inboxes_needs_reconnect} reconnect
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                      <span className="text-fg">{Number(ws.credits_used_month || 0).toLocaleString()}</span>
                      <span className="text-fg-3">
                        {' / '}
                        {ws.credits_available === null || ws.credits_available === undefined
                          ? '—'
                          : `${ws.credits_available.toLocaleString()}${ws.credits_allowance ? ` of ${ws.credits_allowance.toLocaleString()}` : ''}`}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-fg-3 whitespace-nowrap">
                      {ws.razorpay_subscription_id || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-fg-3 tabular-nums whitespace-nowrap">
                      {formatTimestamp(ws.created_at)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <Link
                        href={`/admin/email/workspaces/${ws.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-surface-2 hover:bg-brand-solid hover:text-fg border border-tint/[0.08] text-xs font-medium text-fg transition-colors"
                      >
                        Inspect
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
