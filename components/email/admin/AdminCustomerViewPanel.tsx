'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Eye, Loader2, RefreshCw, X } from 'lucide-react';
import type { CustomerView } from '@/lib/email/admin/customer-view';

function when(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString();
}

function fmtLimit(used: number, max: number | null) {
  return max === null ? `${used.toLocaleString()} / Unlimited` : `${used.toLocaleString()} / ${max.toLocaleString()}`;
}

const INBOX_STYLE: Record<string, string> = {
  Connected: 'bg-success/10 text-success border-success/20',
  'Needs reconnect': 'bg-danger/10 text-danger border-danger/20',
  Paused: 'bg-warning/10 text-warning border-warning/20',
  'Over plan limit': 'bg-warning/10 text-warning border-warning/20',
};

/**
 * Read-only mirror of what the customer sees on their main screens. Opening it needs a ticket and a
 * reason. The admin picks how long it lasts (default 1 hour); the clock starts when they open it, and
 * Extend adds time up to 8 hours from the first open. Every open, refresh and extension is in the audit log.
 */
const LENGTHS = [
  { minutes: 30, label: '30 minutes' },
  { minutes: 60, label: '1 hour' },
  { minutes: 120, label: '2 hours' },
  { minutes: 240, label: '4 hours' },
];

function countdown(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
export function AdminCustomerViewPanel({
  workspaceId,
  getAuditMeta,
}: {
  workspaceId: string;
  getAuditMeta: (reason: string) => { ticketId: string; reason: string };
}) {
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [token, setToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [view, setView] = useState<CustomerView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const close = useCallback(() => {
    setToken(null);
    setExpiresAt(null);
    setView(null);
  }, []);

  // Countdown, and hide the view the moment the session ends.
  useEffect(() => {
    if (!expiresAt) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  const msLeft = expiresAt ? Date.parse(expiresAt) - nowMs : 0;
  useEffect(() => {
    if (expiresAt && msLeft <= 0) {
      close();
      setError('The customer view has ended. Open it again if you still need it.');
    }
  }, [expiresAt, msLeft, close]);

  // Close the session when leaving the tab or workspace.
  useEffect(() => close, [workspaceId, close]);

  const call = async (payload: Record<string, unknown>) => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/customer-view`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        if (json.code === 'VIEW_EXPIRED' || json.code === 'VIEW_INVALID') close();
        throw new Error(json.error || `Could not load the customer view (${res.status})`);
      }
      if (json.token) setToken(json.token);
      setExpiresAt(json.expiresAt || null);
      setNowMs(Date.now());
      setView(json.view as CustomerView);
    } catch (err: any) {
      setError(err?.message || 'Could not load the customer view');
    } finally {
      setLoading(false);
    }
  };

  const open = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!reason.trim()) {
      setError('Add a reason first. It goes in the audit log.');
      return;
    }
    const meta = getAuditMeta(reason.trim());
    call({ ticketId: meta.ticketId, reason: reason.trim(), minutes });
  };

  const refresh = () => {
    if (token) call({ token });
  };

  const extend = () => {
    if (token) call({ token, extendMinutes: 60 });
  };

  if (!view) {
    return (
      <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold text-fg truncate">View as customer</h2>
          <p className="text-[11px] text-fg-3">
            See the numbers and labels this customer sees on their dashboard, plan, inboxes, campaigns and latest replies.
            Read only. The timer starts when you open it, not when the ticket was created. Every open is logged with your
            ticket and reason, and you can extend it while it is open (up to 8 hours in total).
          </p>
        </div>
        <form onSubmit={open} className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
            placeholder="Reason, e.g. customer says the dashboard shows 0 replies"
            className="flex-1 min-w-0 bg-canvas border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand/40"
          />
          <select
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
            aria-label="How long the view stays open"
            className="bg-canvas border border-tint/[0.08] rounded-lg px-2 py-2 text-xs text-fg focus:outline-none focus:border-brand/40"
          >
            {LENGTHS.map((l) => (
              <option key={l.minutes} value={l.minutes}>
                {l.label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={loading}
            className="px-3 py-2 rounded-lg bg-brand text-white text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
            Open customer view
          </button>
        </form>
        {error && <p className="text-[11px] text-danger">{error}</p>}
      </div>
    );
  }

  const d: any = view.dashboard || {};
  const stat = (label: string, value: unknown) => (
    <div key={label} className="bg-canvas border border-tint/[0.08] rounded-lg p-3 min-w-0">
      <div className="text-[10px] text-fg-3 truncate">{label}</div>
      <div className="text-sm font-semibold text-fg tabular-nums">{value === undefined || value === null ? '—' : String(value)}</div>
    </div>
  );

  return (
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-warning/10 border border-warning/20 rounded-xl px-3 py-2">
        <p className="text-[11px] text-warning">
          Viewing as {view.workspace.name || 'this workspace'} · read only · ends in {countdown(msLeft)} · logged
        </p>
        <div className="flex items-center gap-1.5">
          <button
            onClick={refresh}
            disabled={loading}
            className="px-2 py-1 rounded-md border border-tint/[0.08] bg-surface text-[11px] text-fg-2 flex items-center gap-1 disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button
            onClick={extend}
            disabled={loading}
            title="Keep it open for 1 hour from now (up to 8 hours after you first opened it)"
            className={`px-2 py-1 rounded-md border text-[11px] flex items-center gap-1 disabled:opacity-50 ${
              msLeft < 5 * 60_000 ? 'border-warning/40 bg-warning/10 text-warning' : 'border-tint/[0.08] bg-surface text-fg-2'
            }`}
          >
            <Clock className="w-3 h-3" /> Extend 1 hour
          </button>
          <button
            onClick={close}
            className="px-2 py-1 rounded-md border border-tint/[0.08] bg-surface text-[11px] text-fg-2 flex items-center gap-1"
          >
            <X className="w-3 h-3" /> Close
          </button>
        </div>
      </div>

      {error && <p className="text-[11px] text-danger">{error}</p>}
      {view.checksFailed.length > 0 && (
        <p className="text-[11px] text-warning">Couldn&apos;t load: {view.checksFailed.join(', ')}. Those parts may look emptier than the customer&apos;s screen.</p>
      )}

      <section className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-fg">Dashboard (last 7 days, the customer&apos;s default)</h3>
          <span className="px-2 py-0.5 rounded border border-tint/[0.08] text-[11px] text-fg-2">{view.plan.badge}</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {stat('Emails sent', d.sent)}
          {stat('Replies', d.replies)}
          {stat('Unread replies', d.unreadReplies)}
          {stat('Reply rate', d.replyRate !== undefined ? `${d.replyRate}%` : undefined)}
          {stat('Leads contacted', d.contacted)}
          {stat('Positive', d.positive)}
          {stat('Bounced', d.bounced)}
          {stat('Unsubscribed', d.unsubscribed)}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {stat('Leads (plan)', fmtLimit(view.usage.leadsUsed, view.usage.leadsMax))}
          {stat('Inboxes (plan)', fmtLimit(view.usage.inboxesUsed, view.usage.inboxesMax))}
          {stat('Emails this month', fmtLimit(view.usage.monthlyEmailsUsed, view.usage.monthlyEmailsMax))}
        </div>
      </section>

      <section className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-2">
        <h3 className="text-xs font-semibold text-fg">Email accounts ({view.inboxes.length})</h3>
        {view.inboxes.length === 0 ? (
          <p className="text-[11px] text-fg-3">No inboxes connected. The customer sees an empty Email accounts page.</p>
        ) : (
          <div className="divide-y divide-tint/[0.06]">
            {view.inboxes.map((i) => (
              <div key={i.email} className="py-2 flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <div className="text-xs text-fg truncate">{i.email}</div>
                  {i.detail && <div className="text-[11px] text-fg-3 truncate">{i.detail}</div>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] text-fg-3 tabular-nums">
                    {i.sentToday} / {i.dailyLimit ?? '—'} today
                  </span>
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] ${INBOX_STYLE[i.statusLabel] || ''}`}>{i.statusLabel}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-2">
        <h3 className="text-xs font-semibold text-fg">Campaigns (latest {view.campaigns.length})</h3>
        {view.campaigns.length === 0 ? (
          <p className="text-[11px] text-fg-3">No campaigns yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-fg-3 text-left">
                  <th className="py-1 pr-2 font-medium">Name</th>
                  <th className="py-1 pr-2 font-medium">Status</th>
                  <th className="py-1 pr-2 font-medium text-right">Leads</th>
                  <th className="py-1 pr-2 font-medium text-right">Reached</th>
                  <th className="py-1 font-medium text-right">Replied</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tint/[0.06]">
                {view.campaigns.map((c) => (
                  <tr key={c.id} className="text-fg-2">
                    <td className="py-1.5 pr-2 max-w-[220px] truncate text-fg">{c.name}</td>
                    <td className="py-1.5 pr-2">
                      {c.status}
                      {c.pauseReason ? <span className="text-fg-3"> · {c.pauseReason}</span> : null}
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{c.leads}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{c.contacted}</td>
                    <td className="py-1.5 text-right tabular-nums">{c.replied}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-2">
        <h3 className="text-xs font-semibold text-fg">Latest replies in Unibox</h3>
        <p className="text-[11px] text-fg-3">Sender addresses are masked here. The customer sees them in full.</p>
        {view.recentReplies.length === 0 ? (
          <p className="text-[11px] text-fg-3">No replies yet. The customer sees &quot;No replies yet&quot;.</p>
        ) : (
          <div className="divide-y divide-tint/[0.06]">
            {view.recentReplies.map((r, idx) => (
              <div key={`${r.at}-${idx}`} className="py-1.5 flex items-center justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <div className={`text-xs truncate ${r.unread ? 'text-fg font-semibold' : 'text-fg-2'}`}>{r.subject}</div>
                  <div className="text-[11px] text-fg-3 truncate">{r.from}</div>
                </div>
                <span className="text-[11px] text-fg-3 shrink-0">{when(r.at)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <p className="text-[10px] text-fg-4">Built {when(view.generatedAt)}. Session ends {when(expiresAt)}.</p>
    </div>
  );
}
