'use client';

/** What a cold email lives or dies by: how it looks in the inbox, and a few checks on the writing. */
import React from 'react';
import { bodyStats, inboxLine, LONG_BODY_WORDS, SUBJECT_CUT_OFF } from './sequence-model';

type Sender = Parameters<typeof inboxLine>[2];

export function InboxLine({
  from,
  subject,
  body,
  sender,
  replyTo,
}: {
  from: string;
  subject: string;
  body: string;
  sender?: Sender;
  /** the first email's subject, when a follow-up has none and goes in its thread */
  replyTo?: string;
}) {
  const line = inboxLine(subject || replyTo || '', body, sender);
  const shown = line.subject ? `${!subject && replyTo ? 'Re: ' : ''}${line.subject}` : '';
  return (
    <div>
      <p className="mb-1.5 text-[11px] text-fg-3">How it shows in their inbox</p>
      <div className="flex items-center gap-3 rounded-xl border border-line bg-canvas px-3 py-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand/15 text-xs font-semibold text-brand" aria-hidden="true">
          {(from.trim()[0] || '?').toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-fg">{from}</p>
          <p className="truncate text-xs">
            <span className={shown ? 'font-medium text-fg' : 'italic text-warning'}>{shown || 'No subject'}</span>
            {line.snippet && <span className="text-fg-3"> · {line.snippet}</span>}
          </p>
        </div>
      </div>
    </div>
  );
}

export function WritingChecks({ subject, body, textOnly }: { subject: string; body: string; textOnly: boolean }) {
  const s = bodyStats(body);
  const length = inboxLine(subject, '').subject.length;
  const items: { text: string; warn: boolean }[] = [];
  if (length) items.push({ text: length > SUBJECT_CUT_OFF ? `Subject is ${length} characters and may be cut off on phones` : `Subject ${length} characters`, warn: length > SUBJECT_CUT_OFF });
  items.push({ text: s.words > LONG_BODY_WORDS ? `${s.words} words, long for a cold email` : `${s.words} word${s.words === 1 ? '' : 's'}`, warn: s.words > LONG_BODY_WORDS });
  if (s.links) items.push({ text: `${s.links} link${s.links === 1 ? '' : 's'}${s.links > 2 ? ', which can hurt delivery' : ''}`, warn: s.links > 2 });
  if (s.images) items.push({ text: textOnly ? 'Plain text is on, so pictures are left out' : `${s.images} picture${s.images === 1 ? '' : 's'}`, warn: textOnly });
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Writing checks">
      {items.map((i) => (
        <li key={i.text} className={`rounded-md px-2 py-0.5 text-[11px] tabular-nums ${i.warn ? 'bg-warning/10 text-warning' : 'bg-surface-3 text-fg-2'}`}>
          {i.text}
        </li>
      ))}
    </ul>
  );
}
