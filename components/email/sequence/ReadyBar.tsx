'use client';

/** Above the flow: what to fix before this campaign can send, each one a jump to where it's fixed. */
import React from 'react';
import { AlertTriangle, CircleCheck } from 'lucide-react';
import type { Issue, IssueTarget } from './sequence-model';

export function ReadyBar({ issues, status, onGo }: { issues: Issue[]; status: string; onGo: (target: IssueTarget) => void }) {
  if (status === 'completed') return null;
  const running = status === 'active';
  if (!issues.length) {
    return running ? null : (
      <p className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/[0.06] px-3.5 py-2.5 text-xs text-fg-2">
        <CircleCheck className="h-4 w-4 shrink-0 text-success" />
        {status === 'paused' ? 'Ready to resume. Nothing to fix.' : 'Ready to start. Send yourself a test from Preview first.'}
      </p>
    );
  }
  const fix = issues.filter((i) => i.level === 'fix').length;
  const title = fix
    ? `${fix} thing${fix === 1 ? '' : 's'} to fix before ${running ? 'more can send' : 'you start'}`
    : `${issues.length} thing${issues.length === 1 ? '' : 's'} worth a look before ${running ? 'the next send' : 'you start'}`;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning/[0.06] px-3.5 py-2.5 sm:flex-row sm:items-center">
      <p className="flex shrink-0 items-center gap-2 text-xs font-semibold text-fg">
        <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
        {title}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {issues.slice(0, 5).map((i) => (
          <button
            key={i.text}
            type="button"
            onClick={() => onGo(i.target)}
            className="rounded-full border border-warning/40 bg-surface px-2.5 py-1 text-[11px] text-fg-2 transition-colors hover:border-warning hover:text-fg"
          >
            {i.text}
          </button>
        ))}
        {issues.length > 5 && <span className="py-1 text-[11px] text-fg-3">and {issues.length - 5} more</span>}
      </div>
    </div>
  );
}
