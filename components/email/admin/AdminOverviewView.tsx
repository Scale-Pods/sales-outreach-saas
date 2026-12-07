'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { InfoHoverCard } from '@/components/email/ui/InfoHoverCard';

interface PlatformDailyMetrics {
  metric_date: string;
  total_users: number;
  total_workspaces: number;
  active_subs_inr: number;
  active_subs_usd: number;
  mrr_inr_paise: number;
  mrr_usd_cents: number;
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
}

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
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<PlatformDailyMetrics | null>(null);
  const [heartbeats, setHeartbeats] = useState<WorkerHeartbeat[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceDirectoryRow[]>([]);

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

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveQuery(searchInput.trim());
  };

  return (
    <div className="space-y-6 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-lg font-semibold text-zinc-100 tracking-tight truncate">
              {directoryOnly ? 'Workspace Directory' : 'Platform Overview'}
            </h1>
            <InfoHoverCard
              title="Phase 1 Ops Overview"
              description="Metrics are served from ops.platform_daily_metrics and inspected via AAL2-gated service_role wrappers."
            />
          </div>
          <p className="text-xs text-zinc-400 truncate">
            {directoryOnly
              ? 'Search tenants by workspace name, UUID, owner email, or Razorpay subscription ID.'
              : 'Rollup KPIs, live background worker heartbeats, and searchable workspace directory.'}
          </p>
        </div>

        {!directoryOnly && (
          <div className="flex items-center gap-2.5 shrink-0">
            {metrics?.updated_at && (
              <span className="text-[11px] text-zinc-500 tabular-nums hidden md:inline">
                Updated {formatTimestamp(metrics.updated_at)}
              </span>
            )}
            <button
              type="button"
              onClick={handleRefreshRollup}
              disabled={refreshingRollup}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingRollup ? 'animate-spin' : ''}`} />
              Refresh Rollup
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/20 text-red-300 text-xs rounded-lg px-4 py-3">
          {error}
        </div>
      )}

      {!directoryOnly && (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="text-[11px] text-zinc-400 truncate">Total Users</div>
              <div className="text-xl font-semibold text-zinc-100 tabular-nums">
                {metrics ? metrics.total_users.toLocaleString() : '—'}
              </div>
              <div className="text-[11px] text-zinc-500 tabular-nums truncate">
                {metrics ? `${metrics.total_workspaces.toLocaleString()} workspaces` : 'Rollup pending'}
              </div>
            </div>

            <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="text-[11px] text-zinc-400 truncate">Active Subscriptions</div>
              <div className="text-xl font-semibold text-zinc-100 tabular-nums">
                {metrics
                  ? (metrics.active_subs_inr + metrics.active_subs_usd).toLocaleString()
                  : '—'}
              </div>
              <div className="text-[11px] text-zinc-500 tabular-nums truncate">
                {metrics
                  ? `${metrics.active_subs_inr} INR · ${metrics.active_subs_usd} USD`
                  : 'INR / USD split'}
              </div>
            </div>

            <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[11px] text-zinc-400 truncate">MRR (INR)</span>
                <InfoHoverCard
                  title="INR Subscriptions MRR"
                  description="Sum of active Indian Razorpay subscriptions in paise rendered in ₹ without FX conversion."
                />
              </div>
              <div className="text-xl font-semibold text-zinc-100 tabular-nums">
                {metrics ? formatInr(metrics.mrr_inr_paise) : '—'}
              </div>
              <div className="text-[11px] text-zinc-500 tabular-nums truncate">
                {metrics ? `${metrics.active_subs_inr} active INR subs` : ''}
              </div>
            </div>

            <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[11px] text-zinc-400 truncate">MRR (USD)</span>
                <InfoHoverCard
                  title="USD Subscriptions MRR"
                  description="Sum of active international USD subscriptions kept separate from INR billing."
                />
              </div>
              <div className="text-xl font-semibold text-zinc-100 tabular-nums">
                {metrics ? formatUsd(metrics.mrr_usd_cents) : '—'}
              </div>
              <div className="text-[11px] text-zinc-500 tabular-nums truncate">
                {metrics ? `${metrics.active_subs_usd} active USD subs` : ''}
              </div>
            </div>

            <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="text-[11px] text-zinc-400 truncate">24h Emails Sent</div>
              <div className="text-xl font-semibold text-zinc-100 tabular-nums">
                {metrics ? metrics.emails_sent_24h.toLocaleString() : '—'}
              </div>
              <div className="text-[11px] text-zinc-500 tabular-nums truncate">
                {metrics ? `${metrics.connected_inboxes} connected inboxes` : ''}
              </div>
            </div>

            <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-1 min-w-0">
              <div className="text-[11px] text-zinc-400 truncate">Global Bounce Rate (24h)</div>
              <div className="text-xl font-semibold text-zinc-100 tabular-nums">
                {metrics ? `${Number(metrics.bounce_rate_24h || 0).toFixed(2)}%` : '—'}
              </div>
              <div className="text-[11px] text-zinc-500 tabular-nums truncate">
                From ops.send_attempts
              </div>
            </div>
          </div>

          {/* Live Worker Heartbeat Strip */}
          <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <Activity className="w-4 h-4 text-zinc-400 shrink-0" />
                <h2 className="text-xs font-semibold text-zinc-200 truncate">
                  Worker Heartbeats
                </h2>
              </div>
              <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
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
                    className="bg-[#16161A] border border-white/[0.08] rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 min-w-0"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isHealthy ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : isError ? (
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-mono text-zinc-100 truncate">
                          {hb.worker_name}
                        </div>
                        <div className="text-[11px] text-zinc-500 tabular-nums truncate">
                          {formatTimestamp(hb.last_seen_at)}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border shrink-0 ${
                        isHealthy
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          : isError
                          ? 'bg-red-500/10 text-red-300 border-red-500/20'
                          : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                      }`}
                    >
                      {hb.health}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Searchable Workspace Directory */}
      <div className="bg-[#101013] border border-white/[0.08] rounded-xl p-4 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-zinc-100 truncate">
              Workspaces ({workspaces.length})
            </h2>
          </div>

          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 w-full sm:w-auto min-w-0">
            <div className="relative flex-1 sm:w-80 min-w-0">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search workspace, UUID, email, sub_..."
                className="w-full bg-[#16161A] border border-white/[0.08] focus:border-blue-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-[#16161A] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-medium text-zinc-200 transition-colors shrink-0"
            >
              Search
            </button>
          </form>
        </div>

        <div className="w-full max-w-full overflow-x-auto border border-white/[0.08] rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#16161A] border-b border-white/[0.08] text-[11px] font-medium text-zinc-400">
                <th className="py-2.5 px-3 whitespace-nowrap">Workspace</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Owner Email</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Plan / Status</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Country</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Inboxes</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Razorpay Sub ID</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Created</th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-zinc-400">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading workspaces...
                    </span>
                  </td>
                </tr>
              ) : workspaces.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-zinc-500">
                    No matching workspaces found.
                  </td>
                </tr>
              ) : (
                workspaces.map((ws) => (
                  <tr key={ws.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-2.5 px-3 max-w-[220px]">
                      <div className="font-medium text-zinc-100 truncate">{ws.name}</div>
                      <div className="text-[11px] font-mono text-zinc-500 truncate">{ws.id}</div>
                    </td>
                    <td className="py-2.5 px-3 max-w-[200px]">
                      <div className="text-zinc-300 truncate">{ws.owner_email || '—'}</div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#16161A] border border-white/[0.08] font-mono text-[11px] text-zinc-200">
                        <span>{ws.plan_slug}</span>
                        <span className="text-zinc-500">·</span>
                        <span
                          className={
                            ws.subscription_status === 'active'
                              ? 'text-emerald-400'
                              : ws.subscription_status === 'halted'
                              ? 'text-red-400'
                              : 'text-zinc-400'
                          }
                        >
                          {ws.subscription_status}
                        </span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-zinc-300 whitespace-nowrap">
                      {ws.billing_country}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                      <span className="text-zinc-200">
                        {ws.inboxes_connected}/{ws.inboxes_total}
                      </span>
                      {ws.inboxes_needs_reconnect > 0 && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                          {ws.inboxes_needs_reconnect} reconnect
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-400 whitespace-nowrap">
                      {ws.razorpay_subscription_id || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-zinc-400 tabular-nums whitespace-nowrap">
                      {formatTimestamp(ws.created_at)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <Link
                        href={`/admin/email/workspaces/${ws.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#16161A] hover:bg-[#2563EB] hover:text-white border border-white/[0.08] text-xs font-medium text-zinc-200 transition-colors"
                      >
                        Inspect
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
