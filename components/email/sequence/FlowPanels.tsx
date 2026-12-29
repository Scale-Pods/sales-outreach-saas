'use client';

/** The panels beside the flow for its first three nodes: leads, inboxes and schedule. */
import React, { useState } from 'react';
import { AlertTriangle, ArrowRight, Plus, Users } from 'lucide-react';
import { Checkbox, TimePicker, TimezonePicker } from '@/components/email/ui';
import { DEFAULT_BUSINESS_DAYS, DEFAULT_WINDOW_END, DEFAULT_WINDOW_START, validateCampaignSettings } from '@/lib/email/schedule-engine';
import type { SupabaseEmailAccount } from '@/lib/email/types';
import type { SupabaseCampaign } from '../SupabaseCampaignsView';
import { inboxCanSend } from './sequence-model';

const DAYS = [
  ['mon', 'Mon'],
  ['tue', 'Tue'],
  ['wed', 'Wed'],
  ['thu', 'Thu'],
  ['fri', 'Fri'],
  ['sat', 'Sat'],
  ['sun', 'Sun'],
] as const;

const primary =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-solid px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-solid-hover disabled:opacity-50';
const secondary =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-surface-2 px-3.5 py-2 text-xs font-medium text-fg transition-colors hover:border-tint/[0.22]';

function Panel({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5 animate-tab-enter">
      <div>
        <h3 className="text-sm font-semibold text-fg">{title}</h3>
        <p className="mt-0.5 text-xs text-fg-3">{hint}</p>
      </div>
      {children}
    </div>
  );
}

export function LeadsPanel({
  total,
  reachedOut,
  bounced,
  onAdd,
  onView,
}: {
  total: number;
  reachedOut: number;
  bounced: number;
  onAdd: () => void;
  onView: () => void;
}) {
  return (
    <Panel title="Who gets it" hint="The people this campaign emails.">
      <div className="grid grid-cols-3 gap-2">
        {[
          ['Leads', total],
          ['Emailed', reachedOut],
          ['Bounced', bounced],
        ].map(([label, n]) => (
          <div key={label as string} className="rounded-xl border border-line bg-canvas p-3">
            <p className="text-lg font-semibold tabular-nums text-fg">{(n as number).toLocaleString()}</p>
            <p className="text-[11px] text-fg-3">{label}</p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onAdd} className={primary}>
          <Plus className="h-3.5 w-3.5" />
          Add leads
        </button>
        <button type="button" onClick={onView} className={secondary}>
          <Users className="h-3.5 w-3.5" />
          See all leads
        </button>
      </div>
    </Panel>
  );
}

export function InboxPanel({
  accounts,
  selected,
  loading,
  saving,
  onToggle,
  onSettings,
}: {
  accounts: SupabaseEmailAccount[];
  selected: string[];
  loading: boolean;
  saving: boolean;
  onToggle: (ids: string[]) => void;
  onSettings: () => void;
}) {
  const perDay = accounts.filter((a) => selected.includes(a.id) && inboxCanSend(a)).reduce((n, a) => n + (a.daily_send_limit || 0), 0);
  return (
    <Panel title="Send from" hint="Sends are shared between the inboxes you tick. Changes are saved as you make them.">
      {loading && accounts.length === 0 ? (
        <p className="py-4 text-center text-xs text-fg-3">Loading your inboxes…</p>
      ) : accounts.length === 0 ? (
        <p className="rounded-xl border border-warning/40 bg-canvas p-3.5 text-xs text-fg-2">
          No inbox is connected yet. Connect Google, Outlook or an app password under Email accounts first.
        </p>
      ) : (
        <div className="space-y-2">
          {accounts.map((a) => {
            const on = selected.includes(a.id);
            const ok = inboxCanSend(a);
            return (
              <div
                key={a.id}
                onClick={() => !saving && onToggle(on ? selected.filter((x) => x !== a.id) : [...selected, a.id])}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors ${
                  on ? 'border-brand/60 bg-brand/[0.06]' : 'border-line bg-canvas hover:border-tint/[0.22]'
                } ${saving ? 'cursor-wait opacity-70' : ''}`}
              >
                <span onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    checked={on}
                    onCheckedChange={() => !saving && onToggle(on ? selected.filter((x) => x !== a.id) : [...selected, a.id])}
                    ariaLabel={`Send from ${a.email}`}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs font-medium text-fg">{a.email}</p>
                  <p className={`text-[11px] ${ok ? 'text-fg-3' : 'flex items-center gap-1 text-warning'}`}>
                    {ok ? (
                      `Up to ${a.daily_send_limit} a day`
                    ) : (
                      <>
                        <AlertTriangle className="h-3 w-3" />
                        {a.connection_status === 'needs_reconnect' || a.status === 'needs_reconnect' ? 'Needs reconnecting' : 'Paused, so it won’t send'}
                      </>
                    )}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs tabular-nums text-fg-3">{selected.length ? `About ${perDay.toLocaleString()} emails a day` : 'Nothing is ticked yet'}</p>
        <button type="button" onClick={onSettings} className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
          Daily limits and pacing
          <ArrowRight className="h-3 w-3" />
        </button>
      </div>
    </Panel>
  );
}

export type ScheduleDraft = Pick<SupabaseCampaign, 'timezone' | 'send_days' | 'send_window_start' | 'send_window_end' | 'send_in_lead_timezone'>;

export function SchedulePanel({
  campaign,
  saving,
  onSave,
  onSettings,
}: {
  campaign: SupabaseCampaign;
  saving: boolean;
  onSave: (draft: ScheduleDraft) => Promise<boolean>;
  onSettings: () => void;
}) {
  const saved: ScheduleDraft = {
    timezone: campaign.timezone,
    send_days: campaign.send_days?.length ? campaign.send_days : [...DEFAULT_BUSINESS_DAYS],
    send_window_start: campaign.send_window_start || DEFAULT_WINDOW_START,
    send_window_end: campaign.send_window_end || DEFAULT_WINDOW_END,
    send_in_lead_timezone: campaign.send_in_lead_timezone === true,
  };
  const [changes, setChanges] = useState<Partial<ScheduleDraft>>({});
  const draft = { ...saved, ...changes };
  const set = (p: Partial<ScheduleDraft>) => setChanges((c) => ({ ...c, ...p }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const check = validateCampaignSettings({
    ...draft,
    min_delay_seconds: campaign.min_delay_seconds ?? 60,
    max_delay_seconds: campaign.max_delay_seconds ?? 180,
    max_delay_jitter_seconds: campaign.max_delay_jitter_seconds ?? 180,
  });

  return (
    <Panel title="When it sends" hint="Every email goes out inside these days and hours.">
      <div>
        <span className="mb-1.5 block text-xs font-medium text-fg-3">Days</span>
        <div className="flex flex-wrap gap-1.5">
          {DAYS.map(([key, label]) => {
            const on = draft.send_days.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => set({ send_days: on ? draft.send_days.filter((d) => d !== key) : DAYS.map(([k]) => k).filter((k) => k === key || draft.send_days.includes(k)) })}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  on ? 'border-brand bg-brand/15 text-brand' : 'border-line bg-canvas text-fg-3 hover:text-fg'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <span className="mb-1.5 block text-xs font-medium text-fg-3">From</span>
          <TimePicker value={draft.send_window_start} onValueChange={(v) => set({ send_window_start: v })} ariaLabel="Sending starts" />
        </div>
        <div>
          <span className="mb-1.5 block text-xs font-medium text-fg-3">To</span>
          <TimePicker value={draft.send_window_end} onValueChange={(v) => set({ send_window_end: v })} ariaLabel="Sending ends" />
        </div>
      </div>
      <div>
        <span className="mb-1.5 block text-xs font-medium text-fg-3">{draft.send_in_lead_timezone ? 'Time zone when a lead’s isn’t known' : 'Time zone'}</span>
        <TimezonePicker value={draft.timezone} onValueChange={(v) => set({ timezone: v })} ariaLabel="Time zone" />
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-2">
        <Checkbox checked={!!draft.send_in_lead_timezone} onCheckedChange={(v) => set({ send_in_lead_timezone: v })} ariaLabel="Send in each lead's local time" />
        Send in each lead&apos;s local time
      </label>
      {!check.valid && <p className="text-xs text-warning">{check.error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={!dirty || !check.valid || saving}
          onClick={async () => {
            if (await onSave(draft)) setChanges({});
          }}
          className={primary}
        >
          {saving ? 'Saving…' : dirty ? 'Save schedule' : 'Saved'}
        </button>
        <button type="button" onClick={onSettings} className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
          Start and end dates, limits
          <ArrowRight className="h-3 w-3" />
        </button>
      </div>
    </Panel>
  );
}
