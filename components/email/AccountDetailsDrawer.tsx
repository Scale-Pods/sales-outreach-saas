'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { SupabaseEmailAccount, CustomTrackingDomainRecord } from '@/lib/email/types';
import { Checkbox, Select } from '@/components/email/ui';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  X,
  Bold,
  Italic,
  Underline,
  Link2,
  Plus,
  CheckCircle2,
  Loader2,
  Pause,
  Play,
  Tag,
} from 'lucide-react';
import { ScalePodsHealthOrb } from '@/components/email/ui/animations';

interface AccountDetailsDrawerProps {
  account: SupabaseEmailAccount | null;
  trackingDomains: CustomTrackingDomainRecord[];
  onClose: () => void;
  onSaved: () => void;
  onToggleActive: (id: string, currentActive: boolean) => void;
}

export function AccountDetailsDrawer({
  account,
  trackingDomains,
  onClose,
  onSaved,
  onToggleActive,
}: AccountDetailsDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<'activity' | 'settings' | 'campaigns'>('activity');
  const [activitySummary, setActivitySummary] = useState<{
    sent: number;
    opened: number;
    replied: number;
    bounced: number;
  }>({ sent: 0, opened: 0, replied: 0, bounced: 0 });
  const [activitySeries, setActivitySeries] = useState<
    Array<{ iso: string; label: string; sent: number; bounced: number }>
  >([]);
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [signatureHtml, setSignatureHtml] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');
  const [dailyLimit, setDailyLimit] = useState(30);
  const [minWaitMinutes, setMinWaitMinutes] = useState(1);
  const [slowRampEnabled, setSlowRampEnabled] = useState(false);
  const [slowRampStartLimit, setSlowRampStartLimit] = useState(5);
  const [slowRampIncrement, setSlowRampIncrement] = useState(2);
  const [replyToEmail, setReplyToEmail] = useState('');
  const [useCustomTracking, setUseCustomTracking] = useState(false);
  const [trackingDomainId, setTrackingDomainId] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const sigRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!account) return;
    const parts = (account.display_name || '').trim().split(/\s+/);
    setFirstName(account.sender_first_name || parts[0] || '');
    setLastName(account.sender_last_name || parts.slice(1).join(' ') || '');
    setSignatureHtml(account.signature_html || '');
    setTags(Array.isArray(account.tags) ? account.tags : []);
    setDailyLimit(account.daily_send_limit || 30);
    setMinWaitMinutes(account.min_wait_minutes ?? 1);
    setSlowRampEnabled(Boolean(account.slow_ramp_enabled));
    setSlowRampStartLimit(account.slow_ramp_start_limit ?? 5);
    setSlowRampIncrement(account.slow_ramp_increment ?? 2);
    setReplyToEmail(account.reply_to_email || '');
    setUseCustomTracking(Boolean(account.custom_tracking_domain_id));
    setTrackingDomainId(account.custom_tracking_domain_id || '');
    setDrawerTab('activity');
    setErrorMsg(null);

    setLoadingActivity(true);
    fetch(`/api/email/email-accounts/${account.id}/activity`)
      .then((r) => r.json())
      .then((d) => {
        if (d.success) {
          setActivitySummary(d.summary || { sent: 0, opened: 0, replied: 0, bounced: 0 });
          setActivitySeries(Array.isArray(d.series) ? d.series : []);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingActivity(false));
  }, [account]);

  if (!account) return null;

  const applyFormat = (tag: 'b' | 'i' | 'u' | 'a') => {
    const el = sigRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = signatureHtml.slice(start, end) || (tag === 'a' ? 'Website' : 'text');
    let wrapped = `<${tag}>${selected}</${tag}>`;
    if (tag === 'a') {
      const url = window.prompt('Enter link URL:', 'https://');
      if (!url) return;
      wrapped = `<a href="${url}">${selected}</a>`;
    }
    const next = signatureHtml.slice(0, start) + wrapped + signatureHtml.slice(end);
    setSignatureHtml(next);
  };

  const handleAddTag = () => {
    const clean = newTagInput.trim();
    if (!clean || tags.includes(clean)) return;
    setTags([...tags, clean]);
    setNewTagInput('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/email/email-accounts/${account.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender_first_name: firstName.trim() || null,
          sender_last_name: lastName.trim() || null,
          signature_html: signatureHtml,
          tags,
          daily_send_limit: dailyLimit,
          min_wait_minutes: minWaitMinutes,
          slow_ramp_enabled: slowRampEnabled,
          slow_ramp_start_limit: slowRampStartLimit,
          slow_ramp_increment: slowRampIncrement,
          reply_to_email: replyToEmail.trim() || null,
          custom_tracking_domain_id: useCustomTracking ? trackingDomainId || null : null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save account settings');
      }
      onSaved();
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save account settings');
    } finally {
      setSaving(false);
    }
  };

  const selectedDomain = trackingDomains.find((d) => d.id === trackingDomainId);

  if (!account || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-[#101013] border-l border-white/[0.08] h-full flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 pt-4 pb-0 border-b border-white/[0.08] space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Account Details</h2>
              <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">{account.email}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#16161A] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4 text-xs">
              <button
                type="button"
                onClick={() => setDrawerTab('activity')}
                className={`pb-2.5 font-medium border-b-2 transition-colors ${
                  drawerTab === 'activity'
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-zinc-400 hover:text-white'
                }`}
              >
                Activity
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('settings')}
                className={`pb-2.5 font-medium border-b-2 transition-colors ${
                  drawerTab === 'settings'
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-zinc-400 hover:text-white'
                }`}
              >
                Settings
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('campaigns')}
                className={`pb-2.5 font-medium border-b-2 transition-colors ${
                  drawerTab === 'campaigns'
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-zinc-400 hover:text-white'
                }`}
              >
                Campaigns
              </button>
            </div>

            <button
              type="button"
              onClick={() => onToggleActive(account.id, account.is_active)}
              className="mb-2 px-2.5 py-1 rounded-md border border-[#27272A] bg-[#18181B] hover:border-zinc-600 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1.5"
            >
              {account.is_active ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {account.is_active ? 'Pause' : 'Activate'}
            </button>
          </div>
        </div>

        {/* Body */}
        {drawerTab === 'activity' ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="rounded-xl border border-white/[0.08] bg-[#16161A] p-4 space-y-3">
              {(() => {
                const bouncePct =
                  activitySummary.sent > 0
                    ? (activitySummary.bounced / activitySummary.sent) * 100
                    : 0;
                const healthScore = Math.max(
                  15,
                  Math.min(100, Math.round(100 - bouncePct * 8 - (!account.is_active ? 15 : 0)))
                );
                return (
                  <div className="flex items-center justify-between gap-3 pb-1 border-b border-white/[0.06]">
                    <div className="flex items-center gap-3">
                      <ScalePodsHealthOrb score={healthScore} size={48} />
                      <div>
                        <div className="text-xs font-semibold text-white">Summary for Past 7 Days</div>
                        <div className="text-[11px] font-mono text-zinc-400 tabular-nums">
                          Deliverability Health:{' '}
                          <span
                            className={
                              healthScore >= 85
                                ? 'text-emerald-400 font-semibold'
                                : healthScore >= 60
                                ? 'text-amber-300 font-semibold'
                                : 'text-rose-400 font-semibold'
                            }
                          >
                            {healthScore}/100
                          </span>
                        </div>
                      </div>
                    </div>
                    {loadingActivity && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />}
                  </div>
                );
              })()}
              <div className="grid grid-cols-2 gap-3 tabular-nums">
                <div className="p-3 rounded-lg bg-[#101013] border border-white/[0.06]">
                  <div className="text-lg font-semibold text-white">{activitySummary.sent}</div>
                  <div className="text-[11px] text-zinc-400">Emails Sent</div>
                </div>
                <div className="p-3 rounded-lg bg-[#101013] border border-white/[0.06]">
                  <div className="text-lg font-semibold text-amber-400">{activitySummary.opened}</div>
                  <div className="text-[11px] text-zinc-400">Opened</div>
                </div>
                <div className="p-3 rounded-lg bg-[#101013] border border-white/[0.06]">
                  <div className="text-lg font-semibold text-emerald-400">{activitySummary.replied}</div>
                  <div className="text-[11px] text-zinc-400">Replied</div>
                </div>
                <div className="p-3 rounded-lg bg-[#101013] border border-white/[0.06]">
                  <div className="text-lg font-semibold text-rose-400">{activitySummary.bounced}</div>
                  <div className="text-[11px] text-zinc-400">Bounced</div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#16161A] p-4 space-y-3">
              <div className="text-xs font-semibold text-white">Daily Send &amp; Bounce Volume</div>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={activitySeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="label" stroke="#71717a" fontSize={10} tickLine={false} />
                    <YAxis stroke="#71717a" fontSize={10} tickLine={false} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#101013',
                        borderColor: 'rgba(255,255,255,0.1)',
                        borderRadius: '8px',
                        fontSize: '11px',
                      }}
                    />
                    <Bar dataKey="sent" name="Emails sent" fill="#3B82F6" radius={[4, 4, 0, 0]} maxBarSize={20} isAnimationActive={false} />
                    <Bar dataKey="bounced" name="Bounced" fill="#F43F5E" radius={[4, 4, 0, 0]} maxBarSize={20} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="flex items-center justify-center gap-4 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-blue-500" />
                  Emails sent
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                  Bounced
                </span>
              </div>
            </div>
          </div>
        ) : drawerTab === 'settings' ? (
          <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-4">
            {errorMsg && (
              <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300">
                {errorMsg}
              </div>
            )}

            {/* Sender Name */}
            <div className="rounded-xl border border-[#27272A] bg-[#141417] p-4 space-y-3">
              <div className="text-xs font-medium text-white">Sender Name</div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400 block">First Name</label>
                  <input
                    type="text"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="Elena"
                    className="w-full px-3 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400 block">Last Name</label>
                  <input
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="Whitmore"
                    className="w-full px-3 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            </div>

            {/* Signature */}
            <div className="rounded-xl border border-[#27272A] bg-[#141417] p-4 space-y-2.5">
              <div className="text-xs font-medium text-white">Signature</div>
              <div className="rounded-lg border border-[#27272A] bg-[#18181B] overflow-hidden">
                <textarea
                  ref={sigRef}
                  rows={4}
                  value={signatureHtml}
                  onChange={(e) => setSignatureHtml(e.target.value)}
                  placeholder="Warm Regards,<br/>Elena Whitmore<br/>ScalePods"
                  className="w-full p-3 bg-transparent text-xs text-zinc-100 font-mono focus:outline-none resize-none"
                />
                <div className="flex items-center gap-1 px-2.5 py-1.5 border-t border-[#27272A] bg-[#111113]">
                  <button
                    type="button"
                    onClick={() => applyFormat('b')}
                    className="p-1.5 rounded text-zinc-400 hover:text-white hover:bg-[#18181B]"
                    title="Bold"
                  >
                    <Bold className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyFormat('i')}
                    className="p-1.5 rounded text-zinc-400 hover:text-white hover:bg-[#18181B]"
                    title="Italic"
                  >
                    <Italic className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyFormat('u')}
                    className="p-1.5 rounded text-zinc-400 hover:text-white hover:bg-[#18181B]"
                    title="Underline"
                  >
                    <Underline className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyFormat('a')}
                    className="p-1.5 rounded text-zinc-400 hover:text-white hover:bg-[#18181B]"
                    title="Insert Link"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Tags */}
            <div className="rounded-xl border border-[#27272A] bg-[#141417] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-white flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-zinc-400" />
                  Tags
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#18181B] border border-[#27272A] text-[11px] text-zinc-200"
                  >
                    {t}
                    <button
                      type="button"
                      onClick={() => setTags(tags.filter((x) => x !== t))}
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  placeholder="Create or add tag..."
                  className="flex-1 px-3 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={handleAddTag}
                  className="px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-zinc-600 text-xs text-zinc-200 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add
                </button>
              </div>
            </div>

            {/* Campaign Settings */}
            <div className="rounded-xl border border-[#27272A] bg-[#141417] p-4 space-y-4">
              <div className="text-xs font-medium text-white">Campaign Settings</div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400 block">Daily campaign limit</label>
                  <div className="flex items-center rounded-lg bg-[#18181B] border border-[#27272A] px-3 py-1.5">
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={dailyLimit}
                      onChange={(e) => setDailyLimit(Number(e.target.value) || 30)}
                      className="w-full bg-transparent text-xs text-white tabular-nums focus:outline-none"
                    />
                    <span className="text-[11px] text-zinc-500 whitespace-nowrap ml-2">emails/day</span>
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400 block">Minimum wait time</label>
                  <div className="flex items-center rounded-lg bg-[#18181B] border border-[#27272A] px-3 py-1.5">
                    <input
                      type="number"
                      min={0}
                      max={1440}
                      value={minWaitMinutes}
                      onChange={(e) => setMinWaitMinutes(Number(e.target.value) || 0)}
                      className="w-full bg-transparent text-xs text-white tabular-nums focus:outline-none"
                    />
                    <span className="text-[11px] text-zinc-500 whitespace-nowrap ml-2">minute(s)</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 items-start pt-1">
                <div className="space-y-1.5">
                  <div className="text-[11px] text-zinc-300 font-medium">Campaign slow ramp</div>
                  <p className="text-[10px] text-zinc-500 leading-relaxed">
                    Gradually ramp daily sends up to daily cap
                  </p>
                  <div className="flex items-center gap-2 pt-0.5">
                    <Checkbox
                      checked={slowRampEnabled}
                      onCheckedChange={setSlowRampEnabled}
                    />
                    <span className="text-xs text-zinc-200">Enable</span>
                    <span className="px-1.5 py-0.5 rounded bg-blue-600 text-[10px] font-medium text-white">
                      Recommended
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400 block">Reply-to Address</label>
                  <input
                    type="email"
                    value={replyToEmail}
                    onChange={(e) => setReplyToEmail(e.target.value)}
                    placeholder="reply@example.com"
                    className="w-full px-3 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {slowRampEnabled && (
                <div className="rounded-lg border border-[#27272A] bg-[#0F0F12] p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">Effective Limit Today</span>
                    <span className="font-mono text-emerald-400 font-medium tabular-nums">
                      {(() => {
                        const startTs = account.slow_ramp_started_at
                          ? new Date(account.slow_ramp_started_at).getTime()
                          : Date.now();
                        const days = Math.max(0, Math.floor((Date.now() - startTs) / 86400_000));
                        const eff = Math.min(dailyLimit, slowRampStartLimit + days * slowRampIncrement);
                        return `${eff} / ${dailyLimit}`;
                      })()}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[10px] text-zinc-400 block">Start Limit (Day 0)</label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={slowRampStartLimit}
                        onChange={(e) => setSlowRampStartLimit(Math.max(1, Number(e.target.value) || 5))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white font-mono tabular-nums focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] text-zinc-400 block">Daily Increment (+/day)</label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={slowRampIncrement}
                        onChange={(e) => setSlowRampIncrement(Math.max(1, Number(e.target.value) || 2))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white font-mono tabular-nums focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Custom Tracking Domain */}
            <div className="rounded-xl border border-[#27272A] bg-[#141417] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-medium text-white">Custom Tracking Domain</div>
                  <div className="text-[11px] text-zinc-500">Use custom tracking domain</div>
                </div>
                <Checkbox checked={useCustomTracking} onCheckedChange={setUseCustomTracking} />
              </div>

              {useCustomTracking && (
                <div className="space-y-2">
                  <Select
                    value={trackingDomainId}
                    onValueChange={setTrackingDomainId}
                    options={[
                      { value: '', label: '-- Select Tracking Domain --' },
                      ...trackingDomains.map((d) => ({
                        value: d.id,
                        label: `${d.domain} (${d.status})`,
                      })),
                    ]}
                  />
                  {selectedDomain && (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 ${
                          selectedDomain.status === 'verified' ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      />
                      <span
                        className={
                          selectedDomain.status === 'verified' ? 'text-emerald-400' : 'text-amber-400'
                        }
                      >
                        {selectedDomain.status === 'verified' ? 'CNAME verified' : 'Pending DNS verification'}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="sticky bottom-0 pt-2 pb-1 bg-[#111113] flex justify-end border-t border-[#27272A]">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save
              </button>
            </div>
          </form>
        ) : (
          <div className="flex-1 overflow-y-auto p-5 space-y-3">
            <div className="rounded-xl border border-[#27272A] bg-[#141417] p-4 space-y-2 text-xs">
              <div className="font-medium text-white">Sending Status & Utilization</div>
              <div className="flex items-center justify-between text-zinc-400">
                <span>Daily Sent</span>
                <span className="font-mono text-white">
                  {account.emails_sent_today} / {account.daily_send_limit}
                </span>
              </div>
              <div className="flex items-center justify-between text-zinc-400">
                <span>Slow Ramp</span>
                <span className="text-zinc-200">{account.slow_ramp_enabled ? 'Active (14-day)' : 'Off'}</span>
              </div>
              <div className="flex items-center justify-between text-zinc-400">
                <span>Min Wait Between Sends</span>
                <span className="font-mono text-zinc-200">{account.min_wait_minutes ?? 1} min</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
