'use client';

import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertOctagon,
  ArrowLeft,
  Check,
  Copy,
  Eye,
  FileText,
  History,
  Loader2,
  LogIn,
  Pause,
  Phone,
  RefreshCw,
  Route,
  Send,
  Stethoscope,
  Users,
} from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';
import { PagedItems } from '@/components/ui/pager';
import { enterWorkspace } from '@/components/admin/portal/kit';
import { AdminDiagnosePanel } from '@/components/email/admin/AdminDiagnosePanel';
import { AdminErrorsPanel, formatTs } from '@/components/email/admin/AdminErrorsPanel';
import { AdminLeadTracePanel } from '@/components/email/admin/AdminLeadTracePanel';
import { isResolvedError } from '@/lib/email/admin/error-resolution';

const AdminStepUpModal = dynamic(() => import('@/components/email/admin/AdminStepUpModal').then((m) => m.AdminStepUpModal), { ssr: false });

const TABS = ['diagnose', 'trace', 'errors', 'dispatch', 'numbers', 'templates', 'history', 'leads'] as const;
type Tab = (typeof TABS)[number];

interface Payload {
  workspace: { id: string; name: string; owner_email: string; member_count: number };
  numbers: Array<Record<string, any>>;
  templates: Array<Record<string, any>>;
  campaigns: Array<Record<string, any>>;
  messages: Array<Record<string, any>>;
  error_events: Array<Record<string, any>>;
  history: Array<Record<string, any>>;
  leads: Array<Record<string, any>>;
}

const CARD = 'bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0';
const OK = 'bg-success/10 text-success border-success/20';
const WARN = 'bg-warning/10 text-warning border-warning/20';

/** What a column means, shown on hover over its "i". */
const COLUMN_HELP: Record<string, string> = {
  'Timezone & Window': 'The hours, in the campaign\'s timezone, when it is allowed to send.',
  'Pause Reason': 'Why the app or a person stopped the campaign.',
  Direction: 'Outbound was sent by the business, inbound came from the customer.',
  'Meta reason': 'Why Meta rejected the template, if it did.',
  'Last synced': 'When its status was last read from Meta.',
  Category: 'Meta\'s type for the template: marketing, utility or authentication. It sets the price Meta charges.',
};

function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[]; empty: string }) {
  return (
    <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
      <table className="w-full text-left text-xs border-collapse">
        <thead>
          <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
            {head.map((h) => (
              <th key={h} className="py-2 px-3 whitespace-nowrap">
                {h}
                {COLUMN_HELP[h] && <InfoDot label={h}>{COLUMN_HELP[h]}</InfoDot>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-tint/[0.06]">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={head.length} className="py-6 text-center text-fg-3">{empty}</td>
            </tr>
          ) : (
            <PagedItems size={15} cols={head.length}>{rows}</PagedItems>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** One workspace's WhatsApp, laid out like the email inspector. Billing and credits stay on the email view. */
export function WhatsAppWorkspaceInspector({ workspaceId }: { workspaceId: string }) {
  const [tab, setTab] = useState<Tab>('diagnose');
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [ticket, setTicket] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [stepUp, setStepUp] = useState<{ open: boolean; label: string; retry: (() => Promise<void>) | null }>({ open: false, label: '', retry: null });
  const base = `/api/email/admin/whatsapp/workspaces/${encodeURIComponent(workspaceId)}`;

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (t && TABS.includes(t)) setTab(t);
  }, []);

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch(base, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || `Failed to inspect workspace (${res.status})`);
      setData(json as Payload);
    } catch (err: any) {
      setError(err?.message || 'Failed to inspect workspace');
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    load();
  }, [load]);

  const auditMeta = (reason: string) => ({ ticketId: (ticket || `OPS-${workspaceId.slice(0, 8)}`).trim(), reason });
  const promptStepUp = (retry: () => Promise<void>, label: string) => setStepUp({ open: true, label, retry });

  /** One audited change; asks for a fresh code first when the server wants one. */
  const act = async (key: string, url: string, body: Record<string, unknown>, label: string, done: (json: any) => string) => {
    const run = async () => {
      try {
        setBusy(key);
        setBanner(null);
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...auditMeta(label), ...body }) });
        const json = await res.json().catch(() => ({}));
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') return promptStepUp(run, label);
        if (!res.ok || !json.ok) throw new Error(json.error || `${label} failed (${res.status})`);
        setBanner({ type: 'ok', text: done(json) });
        await load();
      } catch (err: any) {
        setBanner({ type: 'err', text: err?.message || `${label} failed` });
      } finally {
        setBusy(null);
      }
    };
    await run();
  };

  const fix = (action: string, targetId: string, label: string) =>
    act(`${action}:${targetId}`, `${base}/fix`, { action, targetId }, label, (j) => j.fix?.message || `${label}: done`);

  const resolveErrors = async (ids: string[], resolved: boolean) => {
    if (!ids.length) return;
    setResolving(true);
    await act('errors', `/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/errors`, { ids, resolved }, resolved ? 'Marked errors resolved' : 'Reopened errors', (j) =>
      resolved ? `Marked ${j.changed} error(s) resolved.` : `Reopened ${j.changed} error(s).`
    );
    setResolving(false);
  };

  const reveal = async () => {
    try {
      setRevealing(true);
      const res = await fetch(`${base}/reveal-pii`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: ticket.trim() || undefined, reason: 'Support lead diagnostic inspection' }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to reveal');
      setData((prev) => (prev ? { ...prev, leads: json.leads } : prev));
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to reveal' });
    } finally {
      setRevealing(false);
    }
  };

  const back = (
    <Link href="/admin/whatsapp" className="inline-flex items-center gap-1.5 text-xs text-fg-3 hover:text-fg transition-colors">
      <ArrowLeft className="w-3.5 h-3.5" />
      Back to Overview
    </Link>
  );

  if (loading) {
    return (
      <div className="space-y-4 min-w-0 animate-pulse">
        <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 h-20" />
        <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 h-64" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="space-y-4">
        {back}
        <div className="bg-danger/10 border border-danger/20 text-danger text-xs rounded-lg p-4">{error || 'Workspace diagnostics unavailable'}</div>
      </div>
    );
  }

  const ws = data.workspace;
  const openErrors = data.error_events.filter((ev) => !isResolvedError(ev as any)).length;
  const campaignName = new Map(data.campaigns.map((c) => [c.id, c.name]));
  const tabs: Array<{ id: Tab; label: string; icon: React.ComponentType<any>; title: string }> = [
    { id: 'diagnose', title: "Checks what is broken, with safe fixes and a message for the customer", label: 'Diagnose', icon: Stethoscope },
    { id: 'trace', title: "Why one lead's message did or did not go out", label: 'Trace a lead', icon: Route },
    { id: 'errors', title: "Errors the app recorded in this account", label: `Errors & Bugs (${openErrors})`, icon: AlertOctagon },
    { id: 'dispatch', title: "Campaigns and recent messages", label: 'Campaigns & Queue', icon: Send },
    { id: 'numbers', title: "Their WhatsApp numbers and any errors on them", label: 'Numbers', icon: Phone },
    { id: 'templates', title: "Message templates and what Meta decided about each", label: 'Templates', icon: FileText },
    { id: 'history', title: "What support has done on this account", label: 'Fix History', icon: History },
    { id: 'leads', title: "Leads with a phone number, personal details hidden until you reveal them", label: 'Leads (PII Masked)', icon: Users },
  ];

  return (
    <div className="space-y-4 min-w-0">
      <div className="space-y-2.5 min-w-0">
        {back}
        <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="text-base font-semibold text-fg truncate">{ws.name}</h1>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-brand/15 text-brand border border-brand/30">WhatsApp</span>
              <Link href={`/admin/email/workspaces/${ws.id}`} className="text-[11px] text-brand hover:underline">
                Email, billing and credits
              </Link>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-fg-3 font-mono min-w-0">
              <span className="truncate">{ws.id}</span>
              <button
                type="button"
                title="Copy workspace ID"
                onClick={() => {
                  navigator.clipboard?.writeText(ws.id).catch(() => {});
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="text-fg-3 hover:text-fg shrink-0 p-0.5"
              >
                {copied ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
              </button>
              <span className="truncate">· Owner: {ws.owner_email || '\u2014'} · {ws.member_count} member(s)</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => enterWorkspace({ id: ws.id, name: ws.name }, '/dashboard/whatsapp')}
              title="Open the app as this client, editable, every change logged"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-brand text-white hover:bg-brand/90 text-xs font-semibold"
            >
              <LogIn className="w-3.5 h-3.5" />
              Enter workspace
            </button>
            <input
              type="text"
              value={ticket}
              onChange={(e) => setTicket(e.target.value)}
              placeholder="Ticket ID (optional)"
              title="Saved with each change you make here, so it can be traced to a ticket"
              className="w-36 bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-fg placeholder:text-fg-3 outline-none"
            />
            <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-xs text-fg">
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {banner && (
        <div className={`text-xs rounded-lg px-3.5 py-2.5 border ${banner.type === 'ok' ? 'bg-success/10 border-success/20 text-success' : 'bg-danger/10 border-danger/20 text-danger'}`}>
          {banner.text}
        </div>
      )}

      <div className="flex items-center gap-1.5 border-b border-tint/[0.08] overflow-x-auto pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            title={t.title}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              tab === t.id ? 'bg-brand-solid text-white' : 'text-fg-3 hover:text-fg hover:bg-surface-2'
            }`}
          >
            <t.icon className="w-3.5 h-3.5 shrink-0" />
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {tab === 'diagnose' && (
        <AdminDiagnosePanel workspaceId={workspaceId} apiBase="/api/email/admin/whatsapp/workspaces" getAuditMeta={auditMeta} onRequireStepUp={promptStepUp} onChanged={load} />
      )}
      {tab === 'trace' && <AdminLeadTracePanel channel="whatsapp" workspaceId={workspaceId} getAuditMeta={auditMeta} />}
      {tab === 'errors' && <AdminErrorsPanel events={data.error_events} resolving={resolving} onResolve={resolveErrors} />}

      {tab === 'dispatch' && (
        <div className="space-y-4 min-w-0">
          <div className={CARD}>
            <h2 className="text-xs font-semibold text-fg">Campaigns ({data.campaigns.length})</h2>
            <Table
              head={['Campaign', 'Status', 'Timezone & Window', 'Pause Reason', 'Action']}
              empty="No WhatsApp campaigns in this workspace."
              rows={data.campaigns.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 px-3 max-w-[200px]">
                    <div className="text-fg font-medium truncate">{c.name}</div>
                    <div className="text-[11px] font-mono text-fg-3 truncate">{c.id}</div>
                  </td>
                  <td className="py-2 px-3 font-mono whitespace-nowrap">{c.status}</td>
                  <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-2">{c.timezone} · {c.send_window_start}-{c.send_window_end}</td>
                  <td className="py-2 px-3 text-warning max-w-[200px] truncate">{c.pause_reason || '\u2014'}</td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    {c.status === 'active' && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => fix('campaign.pause', c.id, `Pause campaign ${c.name}`)}
                        title="Stops this campaign sending until it is resumed"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-warning/10 hover:bg-warning/20 border border-warning/20 text-[11px] text-warning disabled:opacity-50"
                      >
                        {busy === `campaign.pause:${c.id}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Pause className="w-3 h-3" />}
                        Pause
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            />
          </div>
          <div className={CARD}>
            <h2 className="text-xs font-semibold text-fg">
              Recent Messages ({data.messages.length})
              <InfoDot label="Recent messages">The latest messages sent and received, with why any of them failed.</InfoDot>
            </h2>
            <Table
              head={['Time', 'Direction', 'Type', 'Status', 'Campaign', 'Error']}
              empty="No messages recorded yet."
              rows={data.messages.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-3">{formatTs(m.sent_at || m.created_at)}</td>
                  <td className="py-2 px-3 font-mono">{m.direction}</td>
                  <td className="py-2 px-3 font-mono">{m.message_type || '\u2014'}</td>
                  <td className="py-2 px-3 font-mono">{m.status}</td>
                  <td className="py-2 px-3 max-w-[180px] truncate">{campaignName.get(m.campaign_id) || '\u2014'}</td>
                  <td className="py-2 px-3 text-danger max-w-[240px] truncate" title={m.error || ''}>{m.error || '\u2014'}</td>
                </tr>
              ))}
            />
          </div>
        </div>
      )}

      {tab === 'numbers' && (
        <div className={CARD}>
          <h2 className="text-xs font-semibold text-fg">
            WhatsApp Numbers ({data.numbers.length})
            <InfoDot label="Numbers">Quality is Meta's score from blocks and reports. Limit is how many people the business may message first in 24 hours. No payment method means Meta will not deliver paid messages.</InfoDot>
          </h2>
          {data.numbers.length === 0 ? (
            <div className="py-6 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">No WhatsApp number connected.</div>
          ) : (
            data.numbers.map((n) => (
              <div key={n.id} className="bg-surface-2 border border-tint/[0.08] rounded-lg p-3.5 space-y-2 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-fg truncate">{n.display_phone_number || 'Number pending'} {n.is_default ? '(default)' : ''}</div>
                    <div className="text-[11px] font-mono text-fg-3 truncate">
                      {n.verified_name || 'No display name'} · quality {n.quality_rating || 'unknown'} · limit {n.messaging_limit_tier || 'unknown'}
                      {n.payment?.has_payment_method === false ? ' · no payment method' : ''}
                    </div>
                    <div className="text-[11px] text-fg-3">Last checked with Meta: {formatTs(n.checked_at)}</div>
                  </div>
                  <span className={`text-[11px] font-mono px-2 py-0.5 rounded border ${n.status === 'active' ? OK : WARN}`}>{n.status}</span>
                </div>
                {n.last_error && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-danger">
                    <span className="break-words min-w-0">{n.last_error}</span>
                    {n.status === 'active' && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => fix('number.clear_error', n.id, `Clear error on ${n.display_phone_number || 'number'}`)}
                        title="Removes the saved error message. It does not fix the cause."
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-brand/10 hover:bg-brand/20 border border-brand/30 text-brand disabled:opacity-50"
                      >
                        Clear the error
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'templates' && (
        <div className={CARD}>
          <h2 className="text-xs font-semibold text-fg">Templates ({data.templates.length})</h2>
          <Table
            head={['Name', 'Language', 'Category', 'Status', 'Meta reason', 'Last synced']}
            empty="No templates synced."
            rows={data.templates.map((t) => (
              <tr key={t.id}>
                <td className="py-2 px-3 font-medium text-fg">{t.name}</td>
                <td className="py-2 px-3 font-mono">{t.language}</td>
                <td className="py-2 px-3 font-mono">{t.category}</td>
                <td className="py-2 px-3">
                  <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${String(t.status).toUpperCase() === 'APPROVED' ? OK : WARN}`}>{t.status}</span>
                </td>
                <td className="py-2 px-3 text-fg-3 max-w-[220px] truncate" title={t.rejected_reason || ''}>{t.rejected_reason || '\u2014'}</td>
                <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-3">{formatTs(t.synced_at)}</td>
              </tr>
            ))}
          />
        </div>
      )}

      {tab === 'history' && (
        <div className={CARD}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-fg">Support activity on WhatsApp ({data.history.length})</h2>
            <Link href="/admin/email/audit" className="text-[11px] text-brand hover:underline">Fix history and undo</Link>
          </div>
          <Table
            head={['Time', 'Admin', 'Action', 'Ticket', 'Reason']}
            empty="Nothing recorded yet."
            rows={data.history.map((h) => (
              <tr key={h.id}>
                <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-3">{formatTs(h.created_at)}</td>
                <td className="py-2 px-3">{h.admin_email}</td>
                <td className="py-2 px-3 font-mono">{String(h.action).replace('admin.whatsapp.', '')}</td>
                <td className="py-2 px-3 font-mono">{h.ticket_id || '\u2014'}</td>
                <td className="py-2 px-3 text-fg-3 max-w-[260px] truncate" title={h.reason || ''}>{h.reason || '\u2014'}</td>
              </tr>
            ))}
          />
        </div>
      )}

      {tab === 'leads' && (
        <div className={CARD}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-fg">Latest leads with a phone number ({data.leads.length})</h2>
            <button
              type="button"
              onClick={reveal}
              disabled={revealing || data.leads.every((l) => !l.pii_masked)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] font-medium text-fg disabled:opacity-50"
            >
              {revealing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Eye className="w-3 h-3" />}
              Reveal (audit logged)
            </button>
          </div>
          <Table
            head={['Phone', 'Name', 'Company', 'WhatsApp status', 'Added']}
            empty="No leads with a phone number."
            rows={data.leads.map((l) => (
              <tr key={l.id}>
                <td className="py-2 px-3 font-mono whitespace-nowrap">{l.phone}</td>
                <td className="py-2 px-3">{[l.first_name, l.last_name].filter(Boolean).join(' ') || '\u2014'}</td>
                <td className="py-2 px-3 max-w-[200px] truncate">{l.company || '\u2014'}</td>
                <td className="py-2 px-3 font-mono">{l.whatsapp_status || '\u2014'}</td>
                <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-3">{formatTs(l.created_at)}</td>
              </tr>
            ))}
          />
        </div>
      )}

      <AdminStepUpModal
        open={stepUp.open}
        actionLabel={stepUp.label}
        onClose={() => setStepUp({ open: false, label: '', retry: null })}
        onVerified={async () => {
          const retry = stepUp.retry;
          setStepUp({ open: false, label: '', retry: null });
          if (retry) await retry();
        }}
      />
    </div>
  );
}
