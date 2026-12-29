'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, AlertOctagon, AlertTriangle, ArrowUpRight, Check, CheckCircle2, Clock, Copy, RefreshCw, Search } from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';
import { PagedItems } from '@/components/ui/pager';
import { ChannelSwitch } from '@/components/admin/portal/channel-switch';
import { AdminAttentionPanel } from '@/components/email/admin/AdminAttentionPanel';
import { formatTs } from '@/components/email/admin/AdminErrorsPanel';
import type { WhatsAppDirectoryRow } from '@/lib/whatsapp/admin/inspect';

interface Payload {
  totals: {
    workspaces: number;
    numbers_connected: number;
    numbers_total: number;
    active_campaigns: number;
    sent_24h: number;
    failed_24h: number;
    received_24h: number;
    capped: boolean;
  };
  engine: { lastTickAt: string | null; status: string | null };
  workspaces: Array<WhatsAppDirectoryRow & { owner_email: string }>;
  recent_errors: Array<{ id: string; workspace_id: string | null; workspace_name: string; source: string; status_code: number | null; message: string }>;
}

type Filter = 'all' | 'broken' | 'has_errors';

const COLUMN_HELP: Record<string, string> = {
  Numbers: 'Working numbers out of numbers added. Reconnect means the saved sign-in no longer works.',
  'Active campaigns': 'WhatsApp campaigns running now.',
  'Failed (24h)': 'Messages that could not be sent.',
  'Errors (24h)': 'Errors the app recorded for them.',
};

const CARD = 'bg-surface border border-tint/[0.08] rounded-xl p-4';

/** WhatsApp side of the portal's health page: the same layout as the email overview. */
export function WhatsAppOverviewView() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch('/api/email/admin/whatsapp/overview', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || `Failed to load (${res.status})`);
      setData(json as Payload);
    } catch (err: any) {
      setError(err?.message || 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const copyId = (id: string) => {
    navigator.clipboard?.writeText(id).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  };

  const all = data?.workspaces || [];
  const q = search.trim().toLowerCase();
  const rows = all.filter((w) => {
    if (filter === 'broken' && w.numbers_broken === 0) return false;
    if (filter === 'has_errors' && w.error_count_24h === 0 && w.failed_24h === 0) return false;
    return !q || w.name.toLowerCase().includes(q) || w.id.includes(q) || w.owner_email.toLowerCase().includes(q);
  });
  const t = data?.totals;
  const tickAge = data?.engine.lastTickAt ? Date.now() - Date.parse(data.engine.lastTickAt) : Infinity;
  const health = data?.engine.status === 'error' ? 'error' : tickAge > 30 * 60_000 ? 'stale' : 'healthy';

  const kpis = t
    ? [
        { label: 'Workspaces on WhatsApp', info: 'Client accounts that use WhatsApp, and campaigns running now.', value: t.workspaces.toLocaleString(), note: `${t.active_campaigns} active campaigns` },
        { label: 'Connected numbers', info: 'WhatsApp numbers that work, out of all numbers added.', value: t.numbers_connected.toLocaleString(), note: `${t.numbers_total} added` },
        { label: '24h Messages Sent', info: 'Messages sent in the last 24 hours. Failed ones are not counted.', value: t.sent_24h.toLocaleString(), note: t.capped ? 'Partial: row cap reached' : 'Excludes failed' },
        { label: '24h Failed', info: 'Messages Meta or the app could not send in the last 24 hours.', value: t.failed_24h.toLocaleString(), note: t.sent_24h + t.failed_24h ? `${((t.failed_24h / (t.sent_24h + t.failed_24h)) * 100).toFixed(1)}% of attempts` : 'No sends' },
        { label: '24h Replies In', info: 'Messages customers sent back in the last 24 hours.', value: t.received_24h.toLocaleString(), note: 'Messages received' },
      ]
    : [];

  return (
    <div className="space-y-6 min-w-0">
      <ChannelSwitch active="whatsapp" />
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-fg tracking-tight truncate">WhatsApp Overview</h1>
          <p className="text-xs text-fg-3 truncate">Today&apos;s numbers, the sending engine, and every workspace that uses WhatsApp.</p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-xs font-medium text-white transition-colors shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && <div className="bg-danger/10 border border-danger/20 text-danger text-xs rounded-lg px-4 py-3">{error}</div>}

      {loading && !data ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className={`${CARD} space-y-2.5 animate-pulse`}>
              <div className="h-3 w-20 bg-surface-2 rounded" />
              <div className="h-6 w-16 bg-surface-2 rounded" />
              <div className="h-2.5 w-24 bg-surface-2 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
          {kpis.map((k) => (
            <div key={k.label} className={`${CARD} space-y-1 min-w-0`}>
              <div className="text-[11px] text-fg-3">{k.label}<InfoDot label={k.label}>{k.info}</InfoDot></div>
              <div className="text-xl font-semibold text-fg tabular-nums">{k.value}</div>
              <div className="text-[11px] text-fg-3 tabular-nums truncate">{k.note}</div>
            </div>
          ))}
        </div>
      )}

      <AdminAttentionPanel channel="whatsapp" />

      {data && (
        <div className={`${CARD} space-y-3 min-w-0`}>
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="w-4 h-4 text-fg-3 shrink-0" />
            <h2 className="text-xs font-semibold text-fg truncate">Sending engine<InfoDot label="Sending engine">The background job that sends campaign messages. Stale means it has not run for 30 minutes, so nothing is going out.</InfoDot></h2>
          </div>
          <div className="bg-surface-2 border border-tint/[0.08] rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 min-w-0 md:max-w-sm">
            <div className="flex items-center gap-2.5 min-w-0">
              {health === 'healthy' ? <CheckCircle2 className="w-4 h-4 text-success shrink-0" /> : health === 'error' ? <AlertTriangle className="w-4 h-4 text-danger shrink-0" /> : <Clock className="w-4 h-4 text-warning shrink-0" />}
              <div className="min-w-0">
                <div className="text-xs font-mono text-fg truncate">cron_tick</div>
                <div className="text-[11px] text-fg-3 tabular-nums truncate">{data.engine.lastTickAt ? formatTs(data.engine.lastTickAt) : 'Never'}</div>
              </div>
            </div>
            <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border shrink-0 ${health === 'healthy' ? 'bg-success/10 text-success border-success/20' : health === 'error' ? 'bg-danger/10 text-danger border-danger/20' : 'bg-warning/10 text-warning border-warning/20'}`}>{health}</span>
          </div>
        </div>
      )}

      {data && data.recent_errors.length > 0 && (
        <div className={`${CARD} space-y-3 min-w-0`}>
          <div className="flex items-center gap-2 min-w-0">
            <AlertOctagon className="w-4 h-4 text-danger shrink-0" />
            <h2 className="text-xs font-semibold text-fg truncate">Recent WhatsApp Errors (24h)<InfoDot label="Recent errors">The newest WhatsApp errors across clients. Click one to open that account.</InfoDot></h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {data.recent_errors.slice(0, 6).map((ev) => (
              <Link
                key={ev.id}
                href={ev.workspace_id ? `/admin/whatsapp/workspaces/${ev.workspace_id}?tab=errors` : '/admin/whatsapp'}
                className="bg-surface-2 hover:border-danger/40 border border-tint/[0.08] rounded-lg px-3 py-2.5 transition-colors min-w-0 flex items-start justify-between gap-2.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-danger/10 text-danger border border-danger/20 shrink-0">
                      {ev.source} {ev.status_code ?? ''}
                    </span>
                    <span className="text-xs font-medium text-fg truncate">{ev.workspace_name}</span>
                  </div>
                  <div className="text-[11px] text-fg-3 truncate">{ev.message}</div>
                </div>
                <ArrowUpRight className="w-3.5 h-3.5 text-fg-3 shrink-0 mt-0.5" />
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className={`${CARD} space-y-4 min-w-0`}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 min-w-0">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <h2 className="text-sm font-semibold text-fg truncate">Workspaces ({rows.length})</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${all.length})` },
                  { id: 'broken', label: `Number problem (${all.filter((w) => w.numbers_broken > 0).length})` },
                  { id: 'has_errors', label: `Has Errors (${all.filter((w) => w.error_count_24h > 0 || w.failed_24h > 0).length})` },
                ] as Array<{ id: Filter; label: string }>
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilter(pill.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors tabular-nums ${
                    filter === pill.id ? 'bg-brand-solid text-white border-brand/40' : 'bg-surface-2 text-fg-3 border-tint/[0.08] hover:text-fg'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>
          <div className="relative w-full lg:w-80 min-w-0">
            <Search className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, workspace ID or owner email..."
              className="w-full bg-surface-2 border border-tint/[0.08] focus:border-brand rounded-lg pl-8 pr-3 py-1.5 text-xs text-fg placeholder:text-fg-3 outline-none"
            />
          </div>
        </div>

        <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] font-medium text-fg-3">
                {['Workspace', 'Owner Email', 'Numbers', 'Active campaigns', 'Sent (24h)', 'Failed (24h)', 'Errors (24h)', 'Created'].map((h) => (
                  <th key={h} className="py-2.5 px-3 whitespace-nowrap">
                    {h}
                    {COLUMN_HELP[h] && <InfoDot label={h}>{COLUMN_HELP[h]}</InfoDot>}
                  </th>
                ))}
                <th className="py-2.5 px-3 whitespace-nowrap text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tint/[0.06]">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-fg-3">
                    {loading ? 'Loading...' : 'No matching workspaces found.'}
                  </td>
                </tr>
              ) : (
                <PagedItems size={15} cols={9}>{rows.map((w) => (
                  <tr key={w.id} className="hover:bg-tint/[0.02] transition-colors">
                    <td className="py-2.5 px-3 max-w-[230px]">
                      <div className="font-medium text-fg truncate">{w.name}</div>
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="text-[11px] font-mono text-fg-3 truncate">{w.id}</span>
                        <button type="button" onClick={() => copyId(w.id)} title="Copy workspace ID" className="text-fg-3 hover:text-fg shrink-0 p-0.5">
                          {copiedId === w.id ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 max-w-[200px]"><div className="text-fg-2 truncate">{w.owner_email || '\u2014'}</div></td>
                    <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                      <span className="text-fg">{w.numbers_connected}/{w.numbers_total}</span>
                      {w.numbers_broken > 0 && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-warning/10 text-warning border border-warning/20">{w.numbers_broken} reconnect</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{w.active_campaigns}</td>
                    <td className="py-2.5 px-3 tabular-nums">{w.sent_24h}</td>
                    <td className={`py-2.5 px-3 tabular-nums ${w.failed_24h ? 'text-danger' : 'text-fg-3'}`}>{w.failed_24h}</td>
                    <td className={`py-2.5 px-3 tabular-nums ${w.error_count_24h ? 'text-danger' : 'text-fg-3'}`}>{w.error_count_24h}</td>
                    <td className="py-2.5 px-3 text-fg-3 tabular-nums whitespace-nowrap">{formatTs(w.created_at)}</td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <Link
                        href={`/admin/whatsapp/workspaces/${w.id}`}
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
