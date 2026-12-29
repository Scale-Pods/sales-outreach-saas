'use client';

import React, { useState } from 'react';
import { Check, Copy, Loader2, Pause, Play, RotateCcw, Search } from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';
import type { LeadTrace, TraceState } from '@/lib/email/admin/lead-trace';

const STATE_STYLE: Record<TraceState, { label: string; cls: string }> = {
  sent: { label: 'Sent', cls: 'bg-success/10 text-success border-success/20' },
  done: { label: 'Finished', cls: 'bg-success/10 text-success border-success/20' },
  sending: { label: 'Sending', cls: 'bg-brand/10 text-brand border-brand/30' },
  waiting: { label: 'Waiting', cls: 'bg-surface-2 text-fg-2 border-tint/[0.08]' },
  blocked: { label: 'Blocked', cls: 'bg-danger/10 text-danger border-danger/20' },
  stopped: { label: 'Stopped', cls: 'bg-warning/10 text-warning border-warning/20' },
};

function when(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString();
}

/**
 * Support answer to "why didn't my lead get the email?". The lookup is audit logged with a masked
 * address. Each campaign row offers the fixes that fit: retry the lead now, pause or resume the campaign.
 */
export function AdminLeadTracePanel({
  workspaceId,
  getAuditMeta,
  channel = 'email',
}: {
  workspaceId: string;
  getAuditMeta: (reason: string) => { ticketId: string; reason: string };
  channel?: 'email' | 'whatsapp';
}) {
  const wa = channel === 'whatsapp';
  const [email, setEmail] = useState('');
  const [trace, setTrace] = useState<LeadTrace | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  /** One audited change, then trace again so the row shows the new state. */
  const act = async (key: string, url: string, body: Record<string, unknown>, label: string) => {
    try {
      setBusy(key);
      setNotice(null);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...getAuditMeta(label), ...body }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || `${label} failed (${res.status})`);
      setNotice({ ok: true, text: json.fix?.message || json.message || `${label}: done` });
      await run();
    } catch (err: any) {
      setNotice({ ok: false, text: err?.message || `${label} failed` });
    } finally {
      setBusy(null);
    }
  };
  const base = `/api/email/admin/${wa ? 'whatsapp/' : ''}workspaces/${encodeURIComponent(workspaceId)}`;

  const run = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email.trim()) return;
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`${base}/lead-trace`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...getAuditMeta(`Trace why a lead did or did not get its ${wa ? 'WhatsApp message' : 'email'}`), email: email.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || `Trace failed (${res.status})`);
      setTrace(json.trace as LeadTrace);
    } catch (err: any) {
      setTrace(null);
      setError(err?.message || 'Trace failed');
    } finally {
      setLoading(false);
    }
  };

  const copy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(key);
    setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1500);
  };

  return (
    <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
      <div className="min-w-0">
        <h2 className="text-xs font-semibold text-fg truncate">Trace a lead<InfoDot label="Trace a lead">Looks up one lead the customer asked about. Looking changes nothing; the retry buttons under a result do.</InfoDot></h2>
        <p className="text-[11px] text-fg-3">
          {wa
            ? "Type the lead's phone number the customer asked about, with the country code. You'll see where its message stands in each campaign and why."
            : "Type the lead's email the customer asked about. You'll see where its email stands in each campaign and why."}
        </p>
      </div>

      <form onSubmit={run} className="flex items-center gap-2 min-w-0">
        <input
          type={wa ? 'tel' : 'email'}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={wa ? '+91 98000 00000' : 'lead@company.com'}
          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg placeholder:text-fg-3"
        />
        <button
          type="submit"
          disabled={loading || !email.trim()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-brand/10 hover:bg-brand/20 border border-brand/30 text-xs text-brand shrink-0 disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          Trace
        </button>
      </form>

      {error && <div className="text-xs rounded-lg px-3.5 py-2.5 border bg-danger/10 border-danger/20 text-danger">{error}</div>}

      {trace && (
        <div className="space-y-2">
          {trace.engine.stale && (
            <div className="text-[11px] rounded-lg px-3 py-2 border bg-danger/10 border-danger/20 text-danger">
              The {wa ? 'sending' : 'email'} engine last ran {trace.engine.lastTickAt ? when(trace.engine.lastTickAt) : 'at an unknown time'}, so nothing is sending right now.
            </div>
          )}
          {notice && (
            <div className={`text-[11px] rounded-lg px-3 py-2 border break-words ${notice.ok ? 'bg-success/10 border-success/20 text-success' : 'bg-danger/10 border-danger/20 text-danger'}`}>
              {notice.text}
            </div>
          )}
          {trace.suppressed && (
            <div className="text-[11px] rounded-lg px-3 py-2 border bg-warning/10 border-warning/20 text-warning break-words">
              {wa ? 'A teammate took over the chat with ' : 'On the do-not-contact list as '}&quot;{trace.suppressed.value}&quot;{trace.suppressed.at ? ` since ${when(trace.suppressed.at)}` : ''}.
            </div>
          )}
          {trace.checksFailed.length > 0 && (
            <div className="text-[11px] rounded-lg px-3 py-2 border bg-warning/10 border-warning/20 text-warning break-words">
              Some lookups could not run: {trace.checksFailed.join('; ')}
            </div>
          )}
          {!trace.leadFound ? (
            <div className="py-6 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
              {wa ? 'No lead with this number in this workspace. Check the country code, or that the customer imported it here.' : 'No lead with this address in this workspace. Check the spelling, or that the customer imported it here.'}
            </div>
          ) : trace.enrollments.length === 0 ? (
            <div className="py-6 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
              The lead exists but isn&apos;t in any campaign, so nothing is scheduled for it.
            </div>
          ) : (
            <ul className="space-y-2">
              {trace.enrollments.map((en) => {
                const st = STATE_STYLE[en.state];
                return (
                  <li key={en.campaignLeadId} className="border border-tint/[0.08] rounded-lg p-3 space-y-2 min-w-0">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${st.cls}`}>{st.label}</span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-fg break-words">
                          {en.campaignName}: {en.headline}
                        </div>
                        <div className="text-[11px] text-fg-3 break-words">{en.detail}</div>
                        <div className="text-[10px] text-fg-3 break-words">
                          Campaign {en.campaignStatus}, lead {en.leadStatus}
                          {en.stepOrder ? `, step ${en.stepOrder} of ${en.totalSteps}` : ''}
                          {en.inboxEmail ? `, sends from ${en.inboxEmail}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="bg-surface-2 border border-tint/[0.06] rounded-md px-2.5 py-2 text-[11px] text-fg-2 break-words">
                      <span className="text-fg-3">Message for the customer: </span>
                      {en.customerMessage}
                    </div>
                    <button
                      type="button"
                      onClick={() => copy(en.campaignLeadId, en.customerMessage)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] text-fg"
                    >
                      {copied === en.campaignLeadId ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                      {copied === en.campaignLeadId ? 'Copied' : 'Copy message'}
                    </button>
                    {(wa ? en.leadStatus === 'failed' || ((en.leadStatus === 'pending' || en.leadStatus === 'sent') && !!en.nextSendAt) : ['failed', 'queued', 'pending'].includes(en.leadStatus)) && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() =>
                          act(`retry:${en.campaignLeadId}`, `${base}/fix`, { action: 'lead.requeue', targetId: en.campaignLeadId }, 'Retry this lead now')
                        }
                        className="ml-1.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] text-fg disabled:opacity-50"
                      >
                        {busy === `retry:${en.campaignLeadId}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                        {en.leadStatus === 'failed' || en.leadStatus === 'queued' ? 'Retry now' : 'Send next'}
                      </button>
                    )}
                    {en.campaignStatus === 'active' ? (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => act(`pause:${en.campaignId}`, `${base}/fix`, { action: 'campaign.pause', targetId: en.campaignId }, `Pause campaign ${en.campaignName}`)}
                        className="ml-1.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-warning/10 hover:bg-warning/20 border border-warning/20 text-[11px] text-warning disabled:opacity-50"
                      >
                        {busy === `pause:${en.campaignId}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Pause className="w-3 h-3" />}
                        Pause campaign
                      </button>
                    ) : !wa && (en.campaignStatus === 'paused' || en.campaignStatus === 'draft') ? (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => {
                          if (!window.confirm(`Start sending "${en.campaignName}" for this customer now?`)) return;
                          act(`start:${en.campaignId}`, `${base}/campaigns/${encodeURIComponent(en.campaignId)}/start`, {}, `Start campaign ${en.campaignName}`);
                        }}
                        className="ml-1.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-success/10 hover:bg-success/20 border border-success/20 text-[11px] text-success disabled:opacity-50"
                      >
                        {busy === `start:${en.campaignId}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                        {en.campaignStatus === 'paused' ? 'Resume campaign' : 'Start campaign'}
                      </button>
                    ) : null}
                    {en.timeline.length > 0 && (
                      <ol className="border-l border-tint/[0.08] ml-1 pl-3 space-y-1">
                        {en.timeline.map((ev, i) => (
                          <li key={`${en.campaignLeadId}:${i}`} className="text-[11px] text-fg-2 break-words">
                            <span className="text-fg-3">{when(ev.at)}</span> {ev.text}
                          </li>
                        ))}
                      </ol>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
