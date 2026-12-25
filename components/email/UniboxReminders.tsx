'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlarmClock } from 'lucide-react';
import { toast } from 'sonner';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/email/ui';

export type Reminder = {
  thread_key: string;
  remind_at: string;
  remind_note: string | null;
  due: boolean;
  subject: string;
  who: string;
};

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Open reminders for the workspace. `supported` stays false until the database update has run. */
export function useReminders(refreshKey: unknown) {
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [supported, setSupported] = useState(false);
  const reload = useCallback(async () => {
    try {
      const d = await fetch('/api/email/unibox/reminders', { cache: 'no-store' }).then((r) => r.json());
      if (!d.success) return;
      setSupported(Boolean(d.supported));
      setReminders(d.reminders || []);
    } catch {
      // keep what we have
    }
  }, []);
  useEffect(() => {
    void reload();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, 60_000);
    return () => clearInterval(timer);
  }, [reload, refreshKey]);
  return { reminders, supported, reload };
}

function atNine(daysAhead: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(9, 0, 0, 0);
  return d;
}

/** The alarm-clock button on an open conversation. */
export function ReminderButton({
  threadKey,
  current,
  onSaved,
}: {
  threadKey: string;
  current: Reminder | undefined;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNote(current?.remind_note || '');
    setCustom('');
  }, [threadKey, current?.remind_note, open]);

  const save = async (at: Date | null) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/email/unibox/threads/${encodeURIComponent(threadKey)}/reminder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remindAt: at ? at.toISOString() : null, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Couldn't save the reminder.");
      toast.success(at ? `You'll be reminded ${when(at.toISOString())} if they haven't replied` : 'Reminder removed');
      setOpen(false);
      onSaved();
    } catch (e: any) {
      toast.error(e?.message || "Couldn't save the reminder.");
    } finally {
      setBusy(false);
    }
  };

  const quick: Array<[string, Date]> = [
    ['Tomorrow', atNine(1)],
    ['In 3 days', atNine(3)],
    ['Next week', atNine(7)],
  ];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={current ? `Reminder set for ${when(current.remind_at)}` : 'Remind me'}
          title={current ? `Reminder: ${when(current.remind_at)}` : 'Remind me'}
          className={`p-1.5 rounded-lg hover:bg-surface-2 transition-colors ${
            current ? (current.due ? 'text-warning' : 'text-brand') : 'text-fg-3 hover:text-fg'
          }`}
        >
          <AlarmClock className="w-4 h-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-64 p-3 space-y-2.5">
        <div className="text-xs font-semibold text-fg">Remind me if they don&apos;t reply</div>
        {current && (
          <p className="text-[11px] text-fg-2">
            {current.due ? 'Due since' : 'Set for'} {when(current.remind_at)}
          </p>
        )}
        <div className="grid grid-cols-3 gap-1.5">
          {quick.map(([label, date]) => (
            <button
              key={label}
              type="button"
              disabled={busy}
              onClick={() => save(date)}
              className="px-2 py-1.5 rounded-lg bg-surface-2 border border-line text-[11px] text-fg hover:border-brand/50 disabled:opacity-50"
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="datetime-local"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            aria-label="Pick a date and time"
            className="min-w-0 flex-1 px-2 py-1.5 rounded-lg bg-surface-2 border border-line text-[11px] text-fg"
          />
          <button
            type="button"
            disabled={busy || !custom}
            onClick={() => save(new Date(custom))}
            className="px-2.5 py-1.5 rounded-lg bg-brand-solid text-white text-[11px] font-medium disabled:opacity-50"
          >
            Set
          </button>
        </div>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note to yourself (optional)"
          aria-label="Reminder note"
          className="w-full px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line text-[11px] text-fg placeholder:text-fg-3"
        />
        {current && (
          <button type="button" disabled={busy} onClick={() => save(null)} className="text-[11px] text-danger hover:underline">
            Remove reminder
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A strip above the conversation list with everything you asked to be reminded about. */
export function ReminderStrip({ reminders, onOpen }: { reminders: Reminder[]; onOpen: (threadKey: string) => void }) {
  const [open, setOpen] = useState(false);
  if (reminders.length === 0) return null;
  const due = reminders.filter((r) => r.due).length;
  return (
    <div className="px-3 py-1.5 border-b border-line">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className={`flex items-center gap-1.5 text-[11px] font-medium ${due ? 'text-warning' : 'text-fg-3 hover:text-fg'}`}>
            <AlarmClock className="w-3.5 h-3.5" />
            {due ? `${due} follow-up${due === 1 ? '' : 's'} due` : `${reminders.length} reminder${reminders.length === 1 ? '' : 's'} set`}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} className="w-72 p-1.5 max-h-72 overflow-y-auto">
          {reminders.map((r) => (
            <button
              key={r.thread_key}
              type="button"
              onClick={() => {
                setOpen(false);
                onOpen(r.thread_key);
              }}
              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-surface-2"
            >
              <div className="text-xs text-fg truncate">{r.who}</div>
              <div className="text-[11px] text-fg-3 truncate">{r.subject}</div>
              <div className={`text-[11px] ${r.due ? 'text-warning' : 'text-fg-3'}`}>
                {r.due ? 'Due' : when(r.remind_at)}
                {r.remind_note ? ` · ${r.remind_note}` : ''}
              </div>
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}
