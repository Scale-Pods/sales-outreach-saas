'use client';

import React from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { diagnosisHeadline, type TicketDiagnosis } from '@/lib/email/admin/ticket-diagnosis';

const STYLE = {
  critical: { cls: 'text-danger', Icon: AlertOctagon },
  warning: { cls: 'text-warning', Icon: AlertTriangle },
  info: { cls: 'text-fg-3', Icon: Info },
} as const;

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * The workspace health check taken when the customer opened the ticket. The Diagnose tab beside it shows
 * the workspace now, so the two together tell support whether the problem is still there.
 */
export function TicketDiagnosisSnapshot({
  diagnosis,
  onUseMessage,
}: {
  diagnosis: TicketDiagnosis;
  onUseMessage?: (text: string) => void;
}) {
  const hasProblem = diagnosis.summary.critical + diagnosis.summary.warning > 0;
  return (
    <details className="text-[11px] rounded-lg border border-tint/[0.08] bg-surface-2" open={hasProblem}>
      <summary className="cursor-pointer px-2.5 py-1.5 flex items-center gap-1.5 text-fg-2 hover:text-fg">
        {hasProblem ? (
          <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${diagnosis.summary.critical ? 'text-danger' : 'text-warning'}`} />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-success" />
        )}
        <span className="truncate">
          When the ticket came in: {diagnosisHeadline(diagnosis)}
        </span>
        <span className="ml-auto shrink-0 tabular-nums text-fg-3">{when(diagnosis.checkedAt)}</span>
      </summary>
      <div className="px-2.5 pb-2.5 space-y-2">
        {diagnosis.findings.map((f) => {
          const { cls, Icon } = STYLE[f.severity];
          return (
            <div key={f.id} className="flex gap-2 min-w-0">
              <Icon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${cls}`} />
              <div className="min-w-0 space-y-0.5">
                <div className="font-medium text-fg break-words">{f.title}</div>
                <div className="text-fg-3 break-words">{f.detail}</div>
                {onUseMessage && f.customerMessage && (
                  <button
                    type="button"
                    onClick={() => onUseMessage(f.customerMessage)}
                    className="text-brand hover:underline"
                  >
                    Use the customer message in my reply
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {diagnosis.moreFindings > 0 && (
          <p className="text-fg-3">And {diagnosis.moreFindings} more. The Diagnose tab shows everything as it is now.</p>
        )}
        {diagnosis.checksFailed > 0 && (
          <p className="text-fg-3">
            {diagnosis.checksFailed} {diagnosis.checksFailed === 1 ? 'check' : 'checks'} could not run at the time.
          </p>
        )}
        <p className="text-fg-3">The Diagnose tab on the right shows the workspace as it is now.</p>
      </div>
    </details>
  );
}
