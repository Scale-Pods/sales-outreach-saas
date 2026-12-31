'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BotOff } from 'lucide-react';
import { toast } from 'sonner';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/email/ui';

export type AiPause = { until: string | null; by: string | null };

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export const pauseText = (p: AiPause) => (p.until ? `until ${day(p.until)}` : 'until you turn it back on');

const url = (threadKey: string) => `/api/email/unibox/threads/${encodeURIComponent(threadKey)}/pause`;

/** Whether the AI is paused for the person in the open conversation, and how to change that. */
export function useAiPause(threadKey: string | null) {
  const [paused, setPaused] = useState<AiPause | null>(null);
  const [busy, setBusy] = useState(false);
  const open = useRef(threadKey);
  open.current = threadKey;

  useEffect(() => {
    setPaused(null);
    if (!threadKey) return;
    fetch(url(threadKey), { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => { if (d.success && open.current === threadKey) setPaused(d.paused); })
      .catch(() => {});
  }, [threadKey]);

  /** days: a number, null for until turned back on, or 'resume' */
  const change = useCallback(async (days: number | null | 'resume') => {
    if (!threadKey) return false;
    setBusy(true);
    try {
      const res = await fetch(url(threadKey), days === 'resume'
        ? { method: 'DELETE' }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ days }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Couldn't update the pause.");
      if (open.current === threadKey) setPaused(data.paused);
      toast.success(data.paused ? `AI paused for this person ${pauseText(data.paused)}` : 'AI is on again for this person');
      return true;
    } catch (e: any) {
      toast.error(e?.message || "Couldn't update the pause.");
      return false;
    } finally {
      setBusy(false);
    }
  }, [threadKey]);

  return { paused, busy, change };
}

type State = ReturnType<typeof useAiPause>;

/** The button beside the conversation's other actions. */
export function AiPauseButton({ paused, busy, change }: State) {
  const [open, setOpen] = useState(false);
  const pick = async (days: number | null | 'resume') => { if (await change(days)) setOpen(false); };
  const choice = 'px-2 py-1.5 rounded-lg bg-surface-2 border border-line text-[11px] text-fg hover:border-brand/50 disabled:opacity-50';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={paused ? `AI paused for this person ${pauseText(paused)}` : 'Pause AI for this person'}
          title={paused ? `AI paused ${pauseText(paused)}` : 'Pause AI for this person'}
          className={`p-1.5 rounded-lg hover:bg-surface-2 transition-colors ${paused ? 'text-warning' : 'text-fg-3 hover:text-fg'}`}
        >
          <BotOff className="w-4 h-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-64 p-3 space-y-2.5">
        <div className="text-xs font-semibold text-fg">{paused ? 'AI is paused for this person' : 'Pause AI for this person'}</div>
        <p className="text-[11px] leading-snug text-fg-3">
          {paused
            ? `Paused ${pauseText(paused)}${paused.by ? ` by ${paused.by}` : ''}.`
            : 'The AI and campaign messages stop for them. Their emails still arrive here, and you can reply yourself.'}
        </p>
        {paused ? (
          <button type="button" disabled={busy} onClick={() => pick('resume')} className={`${choice} w-full`}>Turn back on</button>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              {[1, 7, 30].map((d) => (
                <button key={d} type="button" disabled={busy} onClick={() => pick(d)} className={choice}>{d === 1 ? '1 day' : `${d} days`}</button>
              ))}
            </div>
            <button type="button" disabled={busy} onClick={() => pick(null)} className={`${choice} w-full`}>Until I turn it back on</button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The line above the reply box while the pause holds. */
export function AiPauseStrip({ paused, busy, change }: State) {
  if (!paused) return null;
  return (
    <div role="status" className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-warning/10 text-xs text-warning">
      <span>AI is paused for this person {pauseText(paused)}.</span>
      <button type="button" disabled={busy} onClick={() => change('resume')} className="shrink-0 font-semibold underline disabled:opacity-50">
        Turn back on
      </button>
    </div>
  );
}
