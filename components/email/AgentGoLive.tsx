'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle } from 'lucide-react';

/**
 * What a Reply Agent still needs before it answers real email, in the order to do it, and who it will
 * answer once it does. Read only: every step is done with the controls it points at.
 */
export default function AgentGoLive({
  active,
  autopilot,
  anyLead,
  ourThreadsOnly,
  knowledgeCount,
  tried,
  onTry,
}: {
  /** as saved, not as typed on screen */
  active: boolean;
  autopilot: boolean;
  /** answers anyone on the lead list, not only people emailed through a campaign */
  anyLead: boolean;
  ourThreadsOnly: boolean;
  knowledgeCount: number;
  tried: boolean;
  onTry: () => void;
}) {
  // null while loading or if it can't be read: the step then shows as not ticked, with no warning
  const [inbox, setInbox] = useState<boolean | null>(null);
  const [sortingOff, setSortingOff] = useState(false);

  useEffect(() => {
    const read = (url: string) => fetch(url, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    let live = true;
    void Promise.all([read('/api/email/setup-status'), read('/api/email/ai/settings')]).then(([setup, ai]) => {
      if (!live) return;
      if (setup?.status?.inboxes) setInbox(setup.status.inboxes.active > 0);
      setSortingOff(ai?.settings?.auto_classify_enabled === false);
    });
    return () => {
      live = false;
    };
  }, []);

  const link = 'text-brand hover:underline';
  const steps: { done: boolean; title: string; body: React.ReactNode }[] = [
    {
      done: inbox === true,
      title: 'Connect an inbox',
      body: inbox === true ? 'Your inbox is connected.' : (
        <>Replies arrive there and answers go out from it. <Link href="/dashboard/email?tab=fleet" className={link}>Open Email Accounts</Link></>
      ),
    },
    {
      done: knowledgeCount > 0,
      title: 'Add what it should know',
      body: 'Paste or upload your prices, services and common questions under Knowledge Base. Without them it can’t answer those.',
    },
    {
      done: tried,
      title: 'Try a conversation',
      body: (
        <>Write as a customer and read what it would answer. Nothing is sent. <button type="button" onClick={onTry} className={link}>Try it now</button></>
      ),
    },
    {
      done: active,
      title: 'Turn it on',
      body: !active
        ? 'Press Activate. Keep Review first, so you check each reply before it goes.'
        : autopilot
          ? 'It is on and sends replies by itself. What needs you waits in Unibox.'
          : 'It is on. It writes drafts in Unibox and you send them.',
    },
  ];
  const test = anyLead && !ourThreadsOnly
    ? 'Add another email address of yours to Leads, then write to your inbox from it.'
    : 'Start a campaign with one lead, another email address of yours, and reply to the email you get.';

  return (
    <section className="sp-block space-y-3" aria-label="Set up this agent">
      <div className="text-xs font-semibold text-fg">{active ? 'This agent is on' : 'Set up this agent'}</div>
      {sortingOff && (
        <p className="text-[11px] text-warning">
          Automatic reply sorting is off, so no agent runs. <Link href="/dashboard/copilot#email" className={link}>Turn it on</Link>
        </p>
      )}
      <ol className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title} className="flex items-start gap-2 min-w-0">
            {s.done ? <CheckCircle2 className="w-4 h-4 shrink-0 text-success" aria-label="Done" /> : <Circle className="w-4 h-4 shrink-0 text-fg-3" aria-label="Not done" />}
            <div className="min-w-0">
              <div className="text-xs font-medium text-fg">{i + 1}. {s.title}</div>
              <div className="text-[11px] leading-relaxed text-fg-3">{s.body}</div>
            </div>
          </li>
        ))}
      </ol>
      <p className="border-t border-line pt-2.5 text-[11px] leading-relaxed text-fg-3">
        <span className="font-medium text-fg-2">Who it answers: </span>
        {anyLead ? 'contacts in your Leads list who write to you' : 'people you emailed through a campaign'}. Other mail is left alone and costs no
        credits. <span className="font-medium text-fg-2">To test it for real: </span>
        {test} It acts within a few minutes. Older replies stay as they are until you press Run on Unhandled Replies.
      </p>
    </section>
  );
}
