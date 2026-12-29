'use client';

import { useEffect, useRef, useState } from 'react';
import { TypingDots } from '@/components/platform/typing-dots';
import { ChangeReply, type Kept } from '@/components/platform/change-reply';
import { addLesson, lessonLine, type Lesson } from '@/lib/agents/reply-lessons';
import { DEFAULT_CONSTRAINTS, GUIDANCE_MAX_CHARS } from '@/lib/email/reply-agent-settings';

/**
 * Chat with a Reply Agent before customers do. Write as the customer and see what the agent would write
 * and whether it would send it, using the settings on screen. Nothing is sent or saved.
 */
type Result = {
  outcome: 'send' | 'later' | 'review' | 'none' | 'stop';
  note: string;
  reply: string | null;
  holding: string | null;
  intent: string | null;
  sources: string[];
  alerts: boolean;
  warnings: string[];
};
type Line = { from: 'customer' | 'agent'; text: string } | { from: 'note'; result: Result };

const HEADLINE: Record<Result['outcome'], string> = {
  send: 'Sends by itself',
  later: 'Sends after a wait',
  review: 'Waits for you',
  none: 'No reply',
  stop: 'Stops',
};

/** A whole conversation a customer might have, one tap each. */
const SAMPLES = ['Hi', 'Can you share more details?', 'How much does it cost?', 'Can we book a call?', 'Not now, maybe later', 'Thanks!', 'Please stop emailing me'];

/** The "Other rules" box with a correction added. An empty box keeps the built-in safety rules it stood for. */
export const rulesWithLesson = (rules: unknown, line: string) => addLesson(String(rules || '').trim() || DEFAULT_CONSTRAINTS, line, GUIDANCE_MAX_CHARS);

export default function AgentTestPanel({ agentId, settings, onTried, onKeep }: { agentId: string; settings: Record<string, unknown>; onTried?: () => void; onKeep: (line: string) => Promise<Kept> }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // "Start over" or another agent while an answer is on its way: that answer is dropped
  const round = useRef(0);

  const restart = () => {
    round.current++;
    setLines([]);
    setError('');
    setBusy(false);
  };
  useEffect(restart, [agentId]);

  const ask = async (next: Line[], used: Record<string, unknown>, onFail: () => void) => {
    const at = round.current;
    setLines(next);
    setError('');
    setBusy(true);
    try {
      const messages = next.flatMap((l) => (l.from === 'note' ? [] : [{ from: l.from, text: l.text }])).slice(-12);
      const res = await fetch(`/api/email/agents/${agentId}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages, settings: used }),
      });
      const data = await res.json().catch(() => ({}));
      if (round.current !== at) return;
      if (!res.ok || !data.success) throw new Error(data.error || 'The test did not run.');
      setLines([...next, ...(data.reply ? [{ from: 'agent' as const, text: data.reply }] : []), { from: 'note', result: data }]);
      onTried?.();
    } catch (e: any) {
      if (round.current !== at) return;
      onFail();
      setError(e?.message || 'The test did not run.');
    } finally {
      if (round.current === at) setBusy(false);
    }
  };

  const send = async (sample?: string) => {
    const message = (sample ?? text).trim();
    if (!message || busy) return;
    const before = lines;
    setText('');
    await ask([...before, { from: 'customer', text: message }], settings, () => {
      setLines(before);
      setText(message);
    });
  };

  // the newest reply the agent wrote, with the message it answered
  const replyAt = lines.length >= 3 && lines[lines.length - 2].from === 'agent' ? lines.length - 2 : -1;
  const answered = replyAt > 0 ? lines[replyAt - 1] : null;
  const written = replyAt > 0 && answered?.from === 'customer' ? { asked: answered.text, reply: (lines[replyAt] as { text: string }).text } : null;

  const tryAgain = (lesson: Lesson) => {
    const rules = rulesWithLesson(settings.custom_constraints, lessonLine(lesson));
    if (!rules) return setError('The "Other rules" box is full. Shorten it, then try again.');
    const before = lines;
    void ask(before.slice(0, replyAt), { ...settings, custom_constraints: rules }, () => setLines(before));
  };

  return (
    <section className="sp-block space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-fg">Test your agent</div>
          <div className="text-[11px] text-fg-3">
            Write as a customer. It uses the settings on this page, saved or not, and your saved knowledge. Nothing is sent. Each reply uses AI credits.
          </div>
        </div>
        <button type="button" onClick={restart} disabled={!lines.length} className="shrink-0 text-[11px] text-brand disabled:opacity-40">
          Start over
        </button>
      </div>

      <div className="max-h-96 min-h-24 overflow-y-auto space-y-2 border-y border-line py-2.5" aria-live="polite">
        {!lines.length && <p className="py-6 text-center text-[11px] text-fg-3">Tap a message below, or write your own. Keep going to see a whole conversation.</p>}
        {lines.map((l, i) =>
          l.from === 'note' ? (
            <div key={i} className="text-[11px] leading-relaxed text-fg-3">
              <p>
                <span className="font-semibold text-fg-2">{HEADLINE[l.result.outcome]}.</span> {l.result.note}
                {l.result.alerts ? ' Your escalation email would be told.' : ''}
              </p>
              {l.result.holding && <p>Meanwhile they get: “{l.result.holding}”</p>}
              {(l.result.sources.length > 0 || l.result.intent) && (
                <details>
                  <summary className="cursor-pointer text-brand">Why</summary>
                  {l.result.intent && <p>Read as: {l.result.intent.replace(/_/g, ' ')}</p>}
                  {l.result.sources.length > 0 && <p>Knowledge used: {l.result.sources.join(', ')}</p>}
                </details>
              )}
              {l.result.warnings.map((w) => (
                <p key={w} className="text-amber-500">{w}</p>
              ))}
            </div>
          ) : (
            <p
              key={i}
              className={`w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-xs text-fg ${l.from === 'customer' ? 'bg-tint/[0.07]' : 'ml-auto bg-brand/10'}`}
            >
              {l.text}
            </p>
          ),
        )}
        {busy && <TypingDots label="The agent is writing" className="ml-auto bg-brand/10" />}
      </div>

      {written && !busy && (
        <ChangeReply key={`${lines.length}:${written.reply}`} asked={written.asked} reply={written.reply} busy={busy} onTry={tryAgain} onKeep={(lesson) => onKeep(lessonLine(lesson))} />
      )}
      {error && <p className="text-[11px] text-danger">{error}</p>}
      <div className="flex flex-wrap gap-1.5" aria-label="Sample messages">
        {SAMPLES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => void send(s)}
            disabled={busy}
            className="rounded-full border border-tint/[0.1] px-2.5 py-1 text-[11px] text-fg-2 hover:border-tint/[0.2] disabled:opacity-40"
          >
            {s}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <textarea
          value={text}
          maxLength={4000}
          rows={2}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder="Write as the customer"
          aria-label="Write as the customer"
          className="flex-1 min-w-0 resize-none px-2.5 py-1.5 rounded-lg bg-canvas border border-tint/[0.08] focus:border-brand/50 outline-none text-xs text-fg placeholder:text-fg-3"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={busy || !text.trim()}
          className="self-end px-3 py-1.5 rounded-lg bg-brand-solid text-white text-[11px] font-medium disabled:opacity-40"
        >
          {busy ? 'Testing...' : 'Send'}
        </button>
      </div>
    </section>
  );
}
