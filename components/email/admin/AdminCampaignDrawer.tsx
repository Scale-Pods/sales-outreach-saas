'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Save, ShieldAlert, X } from 'lucide-react';

interface AdminCampaignDrawerProps {
  workspaceId: string;
  campaignId: string | null;
  defaultTicketId?: string;
  onClose: () => void;
  onUpdated: () => void;
  onRequireStepUp: (retryFn: () => Promise<void>, label: string) => void;
}

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export function AdminCampaignDrawer({
  workspaceId,
  campaignId,
  defaultTicketId = '',
  onClose,
  onUpdated,
  onRequireStepUp,
}: AdminCampaignDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [campaign, setCampaign] = useState<Record<string, any> | null>(null);
  const [steps, setSteps] = useState<Array<Record<string, any>>>([]);
  const [accounts, setAccounts] = useState<Array<Record<string, any>>>([]);
  const [leadCounts, setLeadCounts] = useState<Record<string, number>>({});

  // Editable form state
  const [status, setStatus] = useState('paused');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [sendDays, setSendDays] = useState<string[]>(['mon', 'tue', 'wed', 'thu', 'fri']);
  const [windowStart, setWindowStart] = useState('09:00');
  const [windowEnd, setWindowEnd] = useState('18:00');
  const [minDelay, setMinDelay] = useState(120);
  const [maxDelay, setMaxDelay] = useState(300);
  const [jitterSeconds, setJitterSeconds] = useState(60);
  const [bounceRate, setBounceRate] = useState(5);
  const [trackOpens, setTrackOpens] = useState(true);
  const [trackClicks, setTrackClicks] = useState(true);
  const [espMatching, setEspMatching] = useState(false);
  const [skipInvalid, setSkipInvalid] = useState(true);
  const [ticketId, setTicketId] = useState(defaultTicketId);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (defaultTicketId && !ticketId) setTicketId(defaultTicketId);
  }, [defaultTicketId, ticketId]);

  const loadCampaign = useCallback(async () => {
    if (!campaignId) return;
    try {
      setLoading(true);
      setError(null);
      setSuccessMsg(null);
      const res = await fetch(
        `/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/campaigns/${encodeURIComponent(campaignId)}`,
        { cache: 'no-store' }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to load campaign');
      }
      const c = json.campaign;
      setCampaign(c);
      setSteps(json.steps || []);
      setAccounts(json.assigned_accounts || []);
      setLeadCounts(json.lead_status_counts || {});
      setStatus(c.status === 'active' ? 'paused' : c.status || 'paused');
      setTimezone(c.timezone || 'Asia/Kolkata');
      setSendDays(Array.isArray(c.send_days) ? c.send_days : ['mon', 'tue', 'wed', 'thu', 'fri']);
      setWindowStart((c.send_window_start || '09:00').slice(0, 5));
      setWindowEnd((c.send_window_end || '18:00').slice(0, 5));
      setMinDelay(Number(c.min_delay_seconds ?? 120));
      setMaxDelay(Number(c.max_delay_seconds ?? 300));
      setJitterSeconds(Number(c.max_delay_jitter_seconds ?? 60));
      setBounceRate(Number(c.auto_pause_bounce_rate ?? 5));
      setTrackOpens(c.track_opens !== false);
      setTrackClicks(c.track_clicks !== false);
      setEspMatching(Boolean(c.enable_esp_matching));
      setSkipInvalid(c.skip_invalid_leads !== false);
    } catch (err: any) {
      setError(err?.message || 'Failed loading campaign');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, campaignId]);

  useEffect(() => {
    if (campaignId) loadCampaign();
  }, [campaignId, loadCampaign]);

  if (!campaignId) return null;

  const toggleDay = (d: string) => {
    setSendDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  };

  const executeSave = async () => {
    if (!ticketId.trim() || !reason.trim()) {
      setError('Both Ticket ID and Reason are required for audited campaign edits.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      setSuccessMsg(null);
      const payload: Record<string, any> = {
        timezone,
        send_days: sendDays,
        send_window_start: windowStart,
        send_window_end: windowEnd,
        min_delay_seconds: Number(minDelay),
        max_delay_seconds: Number(maxDelay),
        max_delay_jitter_seconds: Number(jitterSeconds),
        auto_pause_bounce_rate: Number(bounceRate),
        track_opens: trackOpens,
        track_clicks: trackClicks,
        enable_esp_matching: espMatching,
        skip_invalid_leads: skipInvalid,
        ticketId: ticketId.trim(),
        reason: reason.trim(),
      };
      if (campaign?.status !== 'active' || status !== 'paused') {
        payload.status = status;
      } else if (status === 'paused' && campaign?.status === 'active') {
        payload.status = 'paused';
      }

      const res = await fetch(
        `/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/campaigns/${encodeURIComponent(campaignId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const json = await res.json();
      if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
        onRequireStepUp(executeSave, 'Edit campaign settings');
        return;
      }
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Save failed (${res.status})`);
      }
      setCampaign(json.campaign);
      setSuccessMsg('Campaign configuration updated & audited.');
      onUpdated();
    } catch (err: any) {
      setError(err?.message || 'Failed updating campaign');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-black/65 backdrop-blur-xs flex justify-end">
      <div className="w-full max-w-2xl bg-[#101013] border-l border-white/[0.1] h-full flex flex-col">
        <header className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-zinc-100 truncate">
              {campaign?.name || 'Campaign Inspector'}
            </h2>
            <p className="text-[11px] font-mono text-zinc-500 truncate">{campaignId}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-zinc-400 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {loading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading deep campaign state...
            </div>
          ) : (
            <>
              {error && (
                <div className="bg-red-500/10 border border-red-500/20 text-red-300 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}
              {successMsg && (
                <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 rounded-lg px-3 py-2 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{successMsg}</span>
                </div>
              )}

              {/* Lead Status Breakdown */}
              <div className="bg-[#16161A] border border-white/[0.08] rounded-lg p-3.5 space-y-2">
                <div className="text-[11px] font-semibold text-zinc-300">
                  Lead Funnel Counts
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2 tabular-nums">
                  {['total', 'pending', 'queued', 'sent', 'replied', 'bounced', 'failed'].map(
                    (k) => (
                      <div key={k} className="bg-[#101013] border border-white/[0.06] rounded p-2">
                        <div className="text-[10px] text-zinc-500 uppercase">{k}</div>
                        <div className="text-sm font-semibold text-zinc-100">
                          {leadCounts[k] ?? 0}
                        </div>
                      </div>
                    )
                  )}
                </div>
              </div>

              {/* Audited Config Editor */}
              <div className="bg-[#16161A] border border-white/[0.08] rounded-lg p-4 space-y-4">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="font-semibold text-zinc-200 truncate">
                    Schedule & Transport Settings
                  </div>
                  <span className="text-[10px] font-mono text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded shrink-0">
                    Step-Up MFA · Active launch blocked
                  </span>
                </div>

                {campaign?.status === 'active' && (
                  <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded px-3 py-2 flex items-center gap-2">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Campaign is currently active. Saving changes can pause it or adjust schedule safely, but admins cannot force-start active sends.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="min-w-0">
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      Target Status (active blocked)
                    </label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value)}
                      className="w-full min-w-0 truncate pr-8 bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 outline-none"
                    >
                      <option value="draft">draft</option>
                      <option value="paused">paused</option>
                      <option value="completed">completed</option>
                    </select>
                  </div>

                  <div className="min-w-0">
                    <label className="block text-[11px] text-zinc-400 mb-1">Timezone</label>
                    <input
                      type="text"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="w-full bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 font-mono outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Window Start</label>
                    <input
                      type="text"
                      value={windowStart}
                      onChange={(e) => setWindowStart(e.target.value)}
                      placeholder="09:00"
                      className="w-full bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 font-mono tabular-nums outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Window End</label>
                    <input
                      type="text"
                      value={windowEnd}
                      onChange={(e) => setWindowEnd(e.target.value)}
                      placeholder="18:00"
                      className="w-full bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 font-mono tabular-nums outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      Min / Max Delay (s)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={minDelay}
                        onChange={(e) => setMinDelay(Number(e.target.value))}
                        className="w-1/2 bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 tabular-nums outline-none"
                      />
                      <input
                        type="number"
                        value={maxDelay}
                        onChange={(e) => setMaxDelay(Number(e.target.value))}
                        className="w-1/2 bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 tabular-nums outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      Jitter (s) / Auto-Pause Bounce (%)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={jitterSeconds}
                        onChange={(e) => setJitterSeconds(Number(e.target.value))}
                        className="w-1/2 bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 tabular-nums outline-none"
                      />
                      <input
                        type="number"
                        step="0.5"
                        value={bounceRate}
                        onChange={(e) => setBounceRate(Number(e.target.value))}
                        className="w-1/2 bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 tabular-nums outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1.5">Send Days</label>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((d) => {
                      const active = sendDays.includes(d);
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => toggleDay(d)}
                          className={`px-2 py-1 rounded text-[11px] font-mono uppercase border ${
                            active
                              ? 'bg-[#2563EB] text-white border-blue-500'
                              : 'bg-[#101013] text-zinc-400 border-white/[0.08]'
                          }`}
                        >
                          {d}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                  {[
                    ['Track Opens', trackOpens, setTrackOpens],
                    ['Track Clicks', trackClicks, setTrackClicks],
                    ['ESP Matching', espMatching, setEspMatching],
                    ['Skip Invalid', skipInvalid, setSkipInvalid],
                  ].map(([label, val, setter]: any) => (
                    <label
                      key={label}
                      className="flex items-center gap-2 bg-[#101013] border border-white/[0.08] rounded px-2.5 py-1.5 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={val}
                        onChange={(e) => setter(e.target.checked)}
                        className="rounded border-zinc-600"
                      />
                      <span className="text-zinc-300 truncate">{label}</span>
                    </label>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      Ticket ID (Required)
                    </label>
                    <input
                      type="text"
                      value={ticketId}
                      onChange={(e) => setTicketId(e.target.value)}
                      placeholder="Ticket UUID or #123"
                      className="w-full bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">
                      Audit Reason (Required)
                    </label>
                    <input
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Adjusted sending window per ticket"
                      className="w-full bg-[#101013] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={executeSave}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
                  >
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    Save Campaign Changes
                  </button>
                </div>
              </div>

              {/* Assigned Inboxes */}
              <div className="bg-[#16161A] border border-white/[0.08] rounded-lg p-3.5 space-y-2">
                <div className="font-semibold text-zinc-200">
                  Assigned Inboxes ({accounts.length})
                </div>
                {accounts.length === 0 ? (
                  <p className="text-zinc-500">No inboxes assigned.</p>
                ) : (
                  <div className="space-y-1.5">
                    {accounts.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between gap-2 bg-[#101013] border border-white/[0.06] rounded px-3 py-1.5"
                      >
                        <span className="font-mono text-zinc-200 truncate">{a.email}</span>
                        <span className="text-[11px] text-zinc-400 tabular-nums shrink-0">
                          {a.emails_sent_today}/{a.daily_send_limit} · {a.connection_status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Sequence Steps & Variants */}
              <div className="bg-[#16161A] border border-white/[0.08] rounded-lg p-3.5 space-y-2.5">
                <div className="font-semibold text-zinc-200">
                  Sequence Steps ({steps.length})
                </div>
                {steps.map((st) => (
                  <div
                    key={st.id}
                    className="bg-[#101013] border border-white/[0.08] rounded-lg p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="text-blue-400 font-semibold">Step {st.step_order}</span>
                      <span className="text-zinc-400 tabular-nums">
                        {st.schedule_mode} · +{st.delay_days}d {st.delay_hours}h
                      </span>
                    </div>
                    {(Array.isArray(st.variants) ? st.variants : []).map((v: any, idx: number) => (
                      <div
                        key={idx}
                        className="bg-[#09090B] border border-white/[0.06] rounded p-2.5 space-y-1"
                      >
                        <div className="text-[11px] font-medium text-zinc-200">
                          Subject: {v.subject || '(Same thread)'}
                        </div>
                        <div className="text-[11px] text-zinc-400 whitespace-pre-wrap line-clamp-4">
                          {String(v.body || '').replace(/<[^>]+>/g, ' ').trim()}
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
