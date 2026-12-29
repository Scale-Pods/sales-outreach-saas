'use client';

import React, { useCallback, useState } from 'react';
import { ChevronDown, Download, History, RefreshCw } from 'lucide-react';
import { formatDiscoveredLeadsCsv } from '@/lib/lead-gen/export';
import { providerName } from '@/lib/lead-gen/messages';

interface PastSearch {
  jobId: string;
  at: string;
  people: number;
  emails: number;
  phones: number;
  providers: string[];
  about: string;
  keptUntil: string | null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** The workspace's saved searches and reveals, each one downloadable again. Loaded when opened. */
export function PastSearches({ onDownload }: { onDownload: (filename: string, csv: string) => void }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<PastSearch[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [paid, setPaid] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (offset: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/lead-gen/history?offset=${offset}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || 'Past searches could not be loaded.');
      setRows((prev) => (offset ? [...prev, ...json.searches] : json.searches));
      setHasMore(Boolean(json.hasMore));
      setPaid(json.paid);
    } catch (e: any) {
      setError(e?.message || 'Past searches could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  const download = async (row: PastSearch) => {
    setBusy(row.jobId);
    setError(null);
    try {
      const res = await fetch(`/api/lead-gen/history?jobId=${row.jobId}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || 'That download failed.');
      onDownload(`scalepods-leads-${row.at.slice(0, 10)}.csv`, formatDiscoveredLeadsCsv(json.leads));
    } catch (e: any) {
      setError(e?.message || 'That download failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="bg-surface border border-tint/[0.08] rounded-xl min-w-0" data-guide="lead-past-searches">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (!open) void load(0);
          setOpen(!open);
        }}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-[11px] font-medium text-fg-3 hover:text-fg"
      >
        <span className="inline-flex items-center gap-1.5">
          <History className="w-3.5 h-3.5" aria-hidden="true" />
          Past searches and downloads
        </span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="border-t border-tint/[0.08] px-3 py-2 space-y-2 text-xs">
          {paid !== null && (
            <p className="text-[11px] text-fg-3">
              {paid
                ? 'Kept for as long as you have a paid plan.'
                : 'On Free, results are kept for a limited time. Download them before the date shown, or subscribe to keep them.'}
            </p>
          )}
          {error && <p className="text-[11px] text-danger" role="alert">{error}</p>}
          {!loading && !error && rows.length === 0 && <p className="text-[11px] text-fg-3">Nothing saved yet.</p>}
          <ul className="divide-y divide-tint/[0.06] max-h-72 overflow-y-auto">
            {rows.map((row) => (
              <li key={row.jobId} className="flex items-center justify-between gap-3 py-1.5 min-w-0">
                <div className="min-w-0">
                  <p className="text-fg truncate">{row.about || row.providers.map(providerName).join(', ') || 'Search'}</p>
                  <p className="text-[11px] text-fg-3 tabular-nums">
                    {day(row.at)} · {count(row.people, 'person', 'people')} · {count(row.emails, 'email')} ·{' '}
                    {count(row.phones, 'phone')}
                    {row.keptUntil ? ` · kept until ${day(row.keptUntil)}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => download(row)}
                  disabled={busy === row.jobId || row.people === 0}
                  aria-label={`Download the search from ${day(row.at)} as CSV`}
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-tint/[0.1] bg-surface-2 hover:bg-tint/[0.1] px-2 py-1 text-[11px] disabled:opacity-50"
                >
                  {busy === row.jobId ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                  CSV
                </button>
              </li>
            ))}
          </ul>
          {loading && <p className="text-[11px] text-fg-3">Loading...</p>}
          {hasMore && !loading && (
            <button type="button" onClick={() => load(rows.length)} className="text-[11px] text-brand hover:underline">
              Show more
            </button>
          )}
        </div>
      )}
    </section>
  );
}
