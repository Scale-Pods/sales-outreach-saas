'use client';

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import React, { useState, useEffect, useCallback } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { Select } from '@/components/email/ui';
import { InfoTooltip } from '@/components/email/ui/Tooltip';
import { EMAIL_HELP } from '@/lib/email/help-glossary';
import { RefreshCw, ArrowUpRight, ArrowDownRight, Search, ArrowUpDown } from 'lucide-react';
import { ScalePodsOrbitalLoader, ScalePodsSignalRadar } from '@/components/email/ui/animations';

interface SupabaseReportsViewProps {
  onOpenCampaign?: (campaignId: string) => void;
}

function DeltaBadge({ delta }: { delta: number }) {
  if (delta === 0) {
    return <span className="text-[11px] font-medium text-fg-3">No change vs previous period</span>;
  }
  const isPositive = delta > 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums ${
        isPositive ? 'text-success' : 'text-danger'
      }`}
    >
      {isPositive ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
      {isPositive ? '+' : ''}
      {delta}% vs previous period
    </span>
  );
}

function MetricChartCard({
  title,
  total,
  dataKey,
  color,
  data,
}: {
  title: string;
  total: number;
  dataKey: string;
  color: string;
  data: any[];
}) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
          <span className="text-xs font-medium text-fg-3">{title}</span>
          <span className="text-sm font-semibold text-fg tabular-nums">{total.toLocaleString()}</span>
        </div>
      </div>
      <div className="h-44 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
            <CartesianGrid stroke="rgb(var(--line-solid))" strokeDasharray="3 3" vertical={false} strokeOpacity={0.5} />
            <XAxis
              dataKey="date"
              tick={{ fill: '#71717A', fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              minTickGap={24}
            />
            <YAxis
              tick={{ fill: '#71717A', fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: 'rgb(var(--surface-2))',
                borderColor: 'rgb(var(--line-solid))',
                borderRadius: '8px',
                fontSize: '12px',
                color: 'rgb(var(--fg))',
              }}
              itemStyle={{ color: 'rgb(var(--fg))' }}
            />
            <Area
              type="monotone"
              dataKey={dataKey}
              stroke={color}
              strokeWidth={2}
              fill={color}
              fillOpacity={0.1}
              activeDot={{ r: 4, fill: color }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function SupabaseReportsView({ onOpenCampaign }: SupabaseReportsViewProps) {
  const [campaignId, setCampaignId] = useState('all');
  const { query } = useDateRange();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [breakdownTab, setBreakdownTab] = useState<'campaigns' | 'accounts'>('campaigns');
  const [tableSearch, setTableSearch] = useState('');
  const [tableStatus, setTableStatus] = useState<'all' | 'active' | 'paused' | 'draft'>('all');
  const [sortKey, setSortKey] = useState<'sent' | 'open_rate' | 'reply_rate' | 'won'>('sent');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  const toggleSort = (key: 'sent' | 'open_rate' | 'reply_rate' | 'won') => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const fetchReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/email/reports/outreach?campaignId=${encodeURIComponent(campaignId)}&${query}`);
      const json = await res.json();
      if (json.success) {
        setData(json);
      }
    } catch (err) {
      console.error('Failed to fetch outreach reports:', err);
    } finally {
      setLoading(false);
    }
  }, [campaignId, query]);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  useEffect(() => {
    const handler = () => fetchReports();
    window.addEventListener('scalepods:data-mutated', handler);
    return () => window.removeEventListener('scalepods:data-mutated', handler);
  }, [fetchReports]);

  const kpis = data?.kpis;
  const series = data?.timeSeries || [];

  const totals = series.reduce(
    (acc: any, row: any) => ({
      totalSent: acc.totalSent + (row.totalSent || 0),
      totalOpens: acc.totalOpens + (row.totalOpens || 0),
      uniqueOpens: acc.uniqueOpens + (row.uniqueOpens || 0),
      totalReplies: acc.totalReplies + (row.totalReplies || 0),
      clicks: acc.clicks + (row.clicks || 0),
    }),
    { totalSent: 0, totalOpens: 0, uniqueOpens: 0, totalReplies: 0, clicks: 0 }
  );

  return (
    <div className="space-y-6 animate-tab-enter">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-56">
            <Select
              value={campaignId}
              onValueChange={setCampaignId}
              options={[
                { value: 'all', label: 'All Campaigns' },
                ...(data?.campaigns || []).map((c: any) => ({ value: c.id, label: c.name })),
              ]}
            />
          </div>
          <DateRangePicker align="start" />
        </div>
        <button
          type="button"
          onClick={fetchReports}
          disabled={loading}
          className="px-3 py-1.5 rounded-lg bg-surface border border-line hover:border-tint/[0.16] text-xs text-fg-2 inline-flex items-center gap-1.5 transition-colors"
        >
          {loading ? (
            <ScalePodsSignalRadar size={14} fast className="text-brand" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          <span>Refresh</span>
        </button>
      </div>

      {/* 8 KPI Cards */}
      {loading && !data ? (
        <div className="space-y-4">
          <div className="py-6 flex items-center justify-center rounded-xl border border-tint/[0.08] bg-surface">
            <ScalePodsOrbitalLoader size="md" label="Loading analytics..." className="text-brand" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-28 rounded-xl border border-line skeleton-shimmer" />
            ))}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-tint/[0.08] bg-surface p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs text-fg-3">
              <span className="w-2 h-2 rounded-full bg-brand" />
              <span>Total sent</span>
            </div>
            <div className="text-2xl font-semibold text-fg tabular-nums">
              {(kpis?.totalSent?.value ?? 0).toLocaleString()}
            </div>
            <DeltaBadge delta={kpis?.totalSent?.deltaPct ?? 0} />
          </div>

          <div className="rounded-xl border border-tint/[0.08] bg-surface p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs text-fg-3">
              <span className="w-2 h-2 rounded-full bg-fg-4" />
              <span>Sequence started</span>
              <InfoTooltip label="What is sequence started?" content={EMAIL_HELP.sequenceStarted} />
            </div>
            <div className="text-2xl font-semibold text-fg tabular-nums">
              {(kpis?.sequenceStarted?.value ?? 0).toLocaleString()}
            </div>
            <DeltaBadge delta={kpis?.sequenceStarted?.deltaPct ?? 0} />
          </div>

          <div className="rounded-xl border border-tint/[0.08] bg-surface p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs text-fg-3">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>Reply rate</span>
              <InfoTooltip label="What is reply rate?" content={EMAIL_HELP.replyRate} />
            </div>
            <div className="text-2xl font-semibold text-fg tabular-nums">
              {kpis?.replyRate?.value ?? 0}%{' '}
              <span className="text-xs font-normal text-fg-3">| {kpis?.replyRate?.count ?? 0}</span>
            </div>
            <DeltaBadge delta={kpis?.replyRate?.deltaPct ?? 0} />
          </div>

          <div className="rounded-xl border border-tint/[0.08] bg-surface p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs text-fg-3">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              <span>Open rate</span>
              <InfoTooltip label="What is open rate?" content={EMAIL_HELP.openRate} />
            </div>
            <div className="text-2xl font-semibold text-fg tabular-nums">
              {kpis?.openRate?.off ? (
                <span title="Open tracking is turned off in your campaigns">Off</span>
              ) : (
                <>
                  {kpis?.openRate?.value ?? 0}%{' '}
                  <span className="text-xs font-normal text-fg-3">| {kpis?.openRate?.count ?? 0}</span>
                </>
              )}
            </div>
            <DeltaBadge delta={kpis?.openRate?.deltaPct ?? 0} />
          </div>

          <div className="rounded-xl border border-tint/[0.08] bg-surface p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs text-fg-3">
              <span className="w-2 h-2 rounded-full bg-cyan-400" />
              <span>Click rate</span>
              <InfoTooltip label="What is click rate?" content={EMAIL_HELP.clickRate} />
            </div>
            <div className="text-2xl font-semibold text-fg tabular-nums">
              {kpis?.clickRate?.value ?? 0}%{' '}
              <span className="text-xs font-normal text-fg-3">| {kpis?.clickRate?.count ?? 0}</span>
            </div>
            <DeltaBadge delta={kpis?.clickRate?.deltaPct ?? 0} />
          </div>

          <div className="rounded-xl border border-tint/[0.08] bg-surface p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs text-fg-3">
              <span className="w-2 h-2 rounded-full bg-violet-400" />
              <span>Positive reply rate</span>
              <InfoTooltip label="What is positive reply rate?" content={EMAIL_HELP.positiveReplyRate} />
            </div>
            <div className="text-2xl font-semibold text-fg tabular-nums">
              {kpis?.positiveReplyRate?.value ?? 0}%{' '}
              <span className="text-xs font-normal text-fg-3">| {kpis?.positiveReplyRate?.count ?? 0}</span>
            </div>
            <DeltaBadge delta={kpis?.positiveReplyRate?.deltaPct ?? 0} />
          </div>

          <div className="rounded-xl border border-tint/[0.08] bg-surface p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs text-fg-3">
              <span className="w-2 h-2 rounded-full bg-blue-400" />
              <span>Opportunities</span>
              <InfoTooltip label="What is opportunities?" content={EMAIL_HELP.opportunities} />
            </div>
            <div className="text-2xl font-semibold text-fg tabular-nums">
              {(kpis?.opportunities?.value ?? 0).toLocaleString()}
            </div>
            <DeltaBadge delta={kpis?.opportunities?.deltaPct ?? 0} />
          </div>

          <div className="rounded-xl border border-tint/[0.08] bg-surface p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs text-fg-3">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>Conversions</span>
              <InfoTooltip label="What is conversions?" content={EMAIL_HELP.conversions} />
            </div>
            <div className="text-2xl font-semibold text-fg tabular-nums">
              {(kpis?.conversions?.value ?? 0).toLocaleString()}
            </div>
            <DeltaBadge delta={kpis?.conversions?.deltaPct ?? 0} />
          </div>
        </div>
      )}

      {/* 5 Smooth Area Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <MetricChartCard
          title="Total sent"
          total={totals.totalSent}
          dataKey="totalSent"
          color="#3B82F6"
          data={series}
        />
        <MetricChartCard
          title="Total opens"
          total={totals.totalOpens}
          dataKey="totalOpens"
          color="#F59E0B"
          data={series}
        />
        <MetricChartCard
          title="Unique opens"
          total={totals.uniqueOpens}
          dataKey="uniqueOpens"
          color="#A855F7"
          data={series}
        />
        <MetricChartCard
          title="Total replies"
          total={totals.totalReplies}
          dataKey="totalReplies"
          color="#10B981"
          data={series}
        />
        <MetricChartCard
          title="Clicks"
          total={totals.clicks}
          dataKey="clicks"
          color="#06B6D4"
          data={series}
        />
      </div>

      {/* Bottom Breakdown Table */}
      <div className="rounded-xl border border-tint/[0.08] bg-surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-tint/[0.08]">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setBreakdownTab('campaigns')}
              className={`pb-1.5 text-xs font-medium border-b-2 transition-colors ${
                breakdownTab === 'campaigns'
                  ? 'border-brand text-fg'
                  : 'border-transparent text-fg-3 hover:text-fg'
              }`}
            >
              Campaigns
            </button>
            <button
              type="button"
              onClick={() => setBreakdownTab('accounts')}
              className={`pb-1.5 text-xs font-medium border-b-2 transition-colors ${
                breakdownTab === 'accounts'
                  ? 'border-brand text-fg'
                  : 'border-transparent text-fg-3 hover:text-fg'
              }`}
            >
              Accounts
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder={`Filter ${breakdownTab}...`}
                className="pl-8 pr-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand w-44"
              />
            </div>
            <div className="w-32">
              <Select
                value={tableStatus}
                onValueChange={(v) => setTableStatus(v as any)}
                options={[
                  { value: 'all', label: 'All Status' },
                  { value: 'active', label: 'Active' },
                  { value: 'paused', label: 'Paused' },
                  { value: 'draft', label: 'Draft' },
                ]}
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          {(() => {
            const rawRows: any[] =
              breakdownTab === 'campaigns'
                ? data?.campaignBreakdown || []
                : data?.accountBreakdown || [];
            const q = tableSearch.trim().toLowerCase();
            const filtered = rawRows
              .filter((r) => {
                const label = String(r.name || r.email || '').toLowerCase();
                if (q && !label.includes(q)) return false;
                if (tableStatus !== 'all' && String(r.status || '').toLowerCase() !== tableStatus) {
                  return false;
                }
                return true;
              })
              .sort((a, b) => {
                const av = Number(a[sortKey] || 0);
                const bv = Number(b[sortKey] || 0);
                return sortDir === 'desc' ? bv - av : av - bv;
              });

            const statusBadgeClass = (s: string) => {
              const st = String(s || '').toLowerCase();
              if (st === 'active') return 'bg-success/15 text-success border-transparent';
              if (st === 'paused') return 'bg-warning/15 text-warning border-transparent';
              if (st === 'error') return 'bg-danger/15 text-danger border-transparent';
              return 'bg-surface-3 text-fg-2 border-tint/[0.08]';
            };

            return (
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-2 text-fg-3 border-b border-tint/[0.08]">
                  <tr>
                    <th className="px-4 py-3 font-medium">
                      {breakdownTab === 'campaigns' ? 'Campaign' : 'Email Account'}
                    </th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('sent')}
                        className="inline-flex items-center gap-1 hover:text-fg"
                      >
                        Sent
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                      <InfoTooltip label="What is sent?" content={EMAIL_HELP.sent} side="bottom" />
                    </th>
                    <th className="px-4 py-3 font-medium text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('open_rate')}
                        className="inline-flex items-center gap-1 hover:text-fg"
                      >
                        Open Rate
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                      <InfoTooltip label="What is open rate?" content={EMAIL_HELP.openRate} side="bottom" />
                    </th>
                    <th className="px-4 py-3 font-medium text-right">
                      <span className="inline-flex items-center gap-1">
                        Click Rate
                        <InfoTooltip label="What is click rate?" content={EMAIL_HELP.clickRate} side="bottom" />
                      </span>
                    </th>
                    <th className="px-4 py-3 font-medium text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('reply_rate')}
                        className="inline-flex items-center gap-1 hover:text-fg"
                      >
                        Reply Rate
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                      <InfoTooltip label="What is reply rate?" content={EMAIL_HELP.replyRate} side="bottom" />
                    </th>
                    <th className="px-4 py-3 font-medium text-right">
                      <span className="inline-flex items-center gap-1">
                        Opportunities
                        <InfoTooltip label="What is opportunities?" content={EMAIL_HELP.opportunities} side="bottom" />
                      </span>
                    </th>
                    <th className="px-4 py-3 font-medium text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('won')}
                        className="inline-flex items-center gap-1 hover:text-fg"
                      >
                        Won
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                      <InfoTooltip label="What counts as won?" content={EMAIL_HELP.won} side="bottom" />
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-tint/[0.06] tabular-nums">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-5 py-8 text-center text-fg-3">
                        No {breakdownTab} match the active filters.
                      </td>
                    </tr>
                  ) : (
                    filtered.map((row: any) => (
                      <tr
                        key={row.id}
                        onClick={() => breakdownTab === 'campaigns' && onOpenCampaign?.(row.id)}
                        className={`hover:bg-surface-2/80 transition-colors ${
                          breakdownTab === 'campaigns' ? 'cursor-pointer' : ''
                        }`}
                      >
                        <td className="px-4 py-3 font-medium text-brand hover:text-brand max-w-[240px] truncate">
                          {row.name || row.email}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-medium capitalize ${statusBadgeClass(
                              row.status
                            )}`}
                          >
                            {row.status || 'draft'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-fg font-medium">
                          {(row.sent || 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {row.opens_off ? (
                            <span className="text-fg-3" title="Open tracking is turned off for this campaign">Off</span>
                          ) : (
                            <>
                              <span className="text-warning font-medium">{row.open_rate ?? 0}%</span>
                              <span className="text-fg-3 ml-1.5">| {row.opened || 0}</span>
                            </>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span className="text-brand font-medium">{row.click_rate ?? 0}%</span>
                          <span className="text-fg-3 ml-1.5">| {row.clicked || 0}</span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span className="text-success font-medium">{row.reply_rate ?? 0}%</span>
                          <span className="text-fg-3 ml-1.5">| {row.replied || 0}</span>
                        </td>
                        <td className="px-4 py-3 text-right text-fg">
                          {(row.opportunities || 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right text-warning font-semibold">
                          {(row.won || 0).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
