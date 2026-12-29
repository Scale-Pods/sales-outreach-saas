'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Pencil,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { CardFacts } from '@/lib/ai/channel-tools/card';
import {
  formatActionTitle,
  type ActionCardStatus,
  type PendingActionPayload,
} from './types';

function HighlightVariables({ text }: { text: string }) {
  const parts = String(text || '').split(/(\{\{[a-zA-Z0-9_]+\}\}|\{[^{}|]+\|[^{}]+\})/g);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith('{{') && part.endsWith('}}')) {
          return (
            <span
              key={idx}
              className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded bg-surface-3 border border-line font-mono text-[11.5px] text-brand"
            >
              {part}
            </span>
          );
        }
        if (part.startsWith('{') && part.endsWith('}') && part.includes('|')) {
          return (
            <span
              key={idx}
              className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded bg-warning/10 border border-warning/30 font-mono text-[11.5px] text-warning"
            >
              {part}
            </span>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
}

function ExpandableSequenceStep({
  step,
  defaultOpen,
}: {
  step: NonNullable<PendingActionPayload['steps']>[number];
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const [variantIdx, setVariantIdx] = useState(0);

  const variants =
    Array.isArray(step.variants) && step.variants.length > 0
      ? step.variants
      : [{ label: 'A', subject: step.subject, body: step.body }];
  const activeVariant = variants[variantIdx] || variants[0];

  const timingLabel =
    step.delay_days && step.delay_days > 0
      ? `Wait ${step.delay_days} ${step.delay_days === 1 ? 'day' : 'days'}`
      : 'Send immediately';

  return (
    <div className="rounded-lg border border-line bg-canvas overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-surface-2/60 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ChevronRight
            className={`w-3.5 h-3.5 text-fg-3 shrink-0 transition-transform duration-150 ${
              open ? 'rotate-90' : ''
            }`}
          />
          <span className="text-[12px] font-medium text-fg truncate">
            Step {step.step_order} · {timingLabel}
          </span>
        </div>
        {!open && activeVariant?.subject && (
          <span className="text-[11px] text-fg-3 truncate max-w-[48%]">
            {activeVariant.subject}
          </span>
        )}
      </button>

      {open && (
        <div className="px-3 pb-3 pt-2 border-t border-line space-y-2 text-[12.5px]">
          {variants.length > 1 && (
            <div className="inline-flex items-center rounded-md bg-surface-2 border border-line p-0.5">
              {variants.map((v, vIdx) => (
                <button
                  key={vIdx}
                  type="button"
                  onClick={() => setVariantIdx(vIdx)}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    variantIdx === vIdx
                      ? 'bg-brand text-white'
                      : 'text-fg-3 hover:text-fg'
                  }`}
                >
                  Variant {v.label || String.fromCharCode(65 + vIdx)}
                </button>
              ))}
            </div>
          )}

          {activeVariant?.subject && (
            <div className="space-y-0.5">
              <div className="text-[11px] font-medium text-fg-3">Subject</div>
              <div className="text-fg font-medium leading-relaxed break-words">
                <HighlightVariables text={activeVariant.subject} />
              </div>
            </div>
          )}

          {activeVariant?.body && (
            <div className="space-y-0.5">
              <div className="text-[11px] font-medium text-fg-3">Body</div>
              <div className="text-fg-2 leading-[1.6] whitespace-pre-wrap break-words rounded-lg bg-surface p-2.5 border border-line">
                <HighlightVariables text={activeVariant.body} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function DiffPreviewTable({
  rows,
}: {
  rows?: Array<{ field: string; before: string; after: string }>;
}) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return (
    <div className="rounded-lg bg-canvas border border-line overflow-hidden">
      <div className="px-3 py-1.5 bg-surface-2 border-b border-line text-[11px] font-medium text-fg-3">
        Proposed changes
      </div>
      <div className="divide-y divide-line text-[12px]">
        {rows.map((r, idx) => (
          <div key={`${r.field}-${idx}`} className="px-3 py-2 space-y-1 min-w-0">
            <div className="text-[11px] text-fg-3 font-mono truncate">{r.field}</div>
            <div className="flex items-center gap-2 flex-wrap tabular-nums">
              <span className="px-1.5 py-0.5 rounded bg-danger/10 text-danger font-mono text-[11.5px] line-through break-all">
                {r.before}
              </span>
              <ArrowRight className="w-3 h-3 text-fg-3 shrink-0" />
              <span className="px-1.5 py-0.5 rounded bg-success/10 text-success font-mono text-[11.5px] break-all">
                {r.after}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface ActionCardProps {
  action: PendingActionPayload;
  status: ActionCardStatus;
  index?: number;
  totalCount?: number;
  isBusy?: boolean;
  executionSummary?: string | null;
  errorMessage?: string | null;
  onApprove?: () => void;
  onReject?: () => void;
  onEdit?: () => void;
  onRetry?: () => void;
  onNavigate?: (route: string) => void;
}

const STATUS_META: Record<
  ActionCardStatus,
  { label: string; border: string; badge: string; icon: React.ReactNode }
> = {
  pending: {
    label: 'Approval needed',
    border: 'border-warning/40',
    badge: 'bg-warning/15 text-warning border-warning/30',
    icon: <AlertTriangle className="w-4 h-4 text-warning shrink-0" />,
  },
  running: {
    label: 'Executing…',
    border: 'border-brand/45',
    badge: 'bg-brand/15 text-brand border-brand/30',
    icon: <Loader2 className="w-4 h-4 text-brand animate-spin shrink-0" />,
  },
  executed: {
    label: 'Executed',
    border: 'border-success/35',
    badge: 'bg-success/15 text-success border-success/30',
    icon: <CheckCircle2 className="w-4 h-4 text-success shrink-0" />,
  },
  cancelled: {
    label: 'Dismissed',
    border: 'border-line',
    badge: 'bg-surface-3 text-fg-3 border-line',
    icon: <XCircle className="w-4 h-4 text-fg-3 shrink-0" />,
  },
  failed: {
    label: 'Failed',
    border: 'border-danger/40',
    badge: 'bg-danger/15 text-danger border-danger/30',
    icon: <AlertCircle className="w-4 h-4 text-danger shrink-0" />,
  },
};

/** What a WhatsApp, CRM or Outreach proposal will do, and the messages it would save. */
function ChannelCardBody({ card, pending }: { card: CardFacts; pending: boolean }) {
  return (
    <div className="space-y-2.5">
      <dl className="space-y-1.5 p-3 rounded-lg bg-canvas border border-line text-[12px]">
        {card.facts.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="text-fg-3 text-[11px]">{f.label}</dt>
            <dd className="text-fg break-words">{f.value}</dd>
          </div>
        ))}
      </dl>
      {card.messages?.map((m, i) => (
        <div key={i} className="space-y-0.5">
          <div className="text-[11px] font-medium text-fg-3 break-words">{m.heading}</div>
          <div className="text-[12px] text-fg-2 leading-[1.6] whitespace-pre-wrap break-words rounded-lg bg-surface p-2.5 border border-line max-h-40 overflow-y-auto">
            <HighlightVariables text={m.body} />
          </div>
        </div>
      ))}
      {card.warnings?.map((w) => (
        <p key={w} className="text-[12px] text-warning">{w}</p>
      ))}
      {pending && <p className="text-[12px] text-fg-3">{card.note}</p>}
    </div>
  );
}

export function ActionCard({
  action,
  status,
  index = 0,
  totalCount = 1,
  isBusy = false,
  executionSummary,
  errorMessage,
  onApprove,
  onReject,
  onEdit,
  onRetry,
  onNavigate,
}: ActionCardProps) {
  const effectiveStatus: ActionCardStatus = isBusy && status === 'pending' ? 'running' : status;
  const meta = STATUS_META[effectiveStatus] || STATUS_META.pending;
  const [collapsedAfterExec, setCollapsedAfterExec] = useState(
    effectiveStatus === 'executed' || effectiveStatus === 'cancelled'
  );

  const title = formatActionTitle(action);
  const isCompactState = effectiveStatus === 'executed' || effectiveStatus === 'cancelled';

  const card: CardFacts | undefined = action.type === 'custom_channel_action' ? action.payload?.card : undefined;
  const viewRoute =
    card?.result_route ||
    action.result_route ||
    (action.type === 'create_campaign_from_brief' ||
    action.type === 'update_campaign_steps' ||
    action.type === 'update_campaign_settings' ||
    action.type === 'set_campaign_status' ||
    action.type === 'manage_subsequences'
      ? '/dashboard/email?tab=campaigns'
      : action.type === 'lead_crm_action' || action.type === 'move_leads_to_campaign'
      ? '/dashboard/email?tab=leads'
      : action.type === 'bulk_pause_accounts' || action.type === 'update_account_settings'
      ? '/dashboard/email?tab=fleet'
      : action.type === 'manage_reply_agent'
      ? '/dashboard/email?tab=agents'
      : null);

  return (
    <div
      className={`rounded-xl border ${meta.border} bg-surface shadow-sm overflow-hidden transition-colors`}
    >
      {/* Card Header */}
      <div className="px-4 py-3 flex items-center justify-between gap-2 bg-surface-2/60 border-b border-line">
        <div className="flex items-center gap-2 min-w-0">
          {meta.icon}
          <span className="text-[13.5px] font-semibold text-fg truncate">
            {totalCount > 1 ? `#${index + 1} · ` : ''}
            {title}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`px-2 py-0.5 rounded-full border text-[11px] font-medium inline-flex items-center gap-1 ${meta.badge}`}
          >
            {meta.label}
          </span>
          {isCompactState && (
            <button
              type="button"
              onClick={() => setCollapsedAfterExec((v) => !v)}
              aria-label={collapsedAfterExec ? 'Expand action details' : 'Collapse action details'}
              className="p-1 rounded-md text-fg-3 hover:text-fg hover:bg-surface-3 transition-colors"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  collapsedAfterExec ? '' : 'rotate-180'
                }`}
              />
            </button>
          )}
        </div>
      </div>

      {/* Compact Result Summary when executed/cancelled and collapsed */}
      {isCompactState && collapsedAfterExec ? (
        <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
          <span className="text-fg-2">
            {executionSummary ||
              (effectiveStatus === 'executed'
                ? 'Changes applied to your workspace.'
                : 'Action was dismissed and not applied.')}
          </span>
          {effectiveStatus === 'executed' && viewRoute && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate(viewRoute)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-2 border border-line hover:border-brand/40 text-[12px] font-medium text-brand transition-colors"
            >
              <span>{card?.result_label || action.result_label || 'View campaign'}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      ) : (
        <div className="p-4 space-y-3 text-[13px] text-left">
          {card && <ChannelCardBody card={card} pending={effectiveStatus === 'pending'} />}

          {/* Create Campaign from Brief */}
          {action.type === 'create_campaign_from_brief' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-lg bg-canvas border border-line text-[12px]">
                <div className="min-w-0">
                  <span className="text-fg-3 block text-[11px]">Campaign name</span>
                  <span className="text-fg font-medium break-words">{action.name}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-fg-3 block text-[11px]">Window &amp; status</span>
                  <span className="text-fg tabular-nums">
                    Draft · {action.timezone} ({action.send_window_start}–{action.send_window_end})
                  </span>
                </div>
                <div className="sm:col-span-2 min-w-0">
                  <span className="text-fg-3 block text-[11px]">Assigned accounts</span>
                  <span className="text-fg-2 font-mono text-[11.5px] break-all">
                    {action.assigned_account_emails?.length
                      ? action.assigned_account_emails.join(', ')
                      : 'None assigned yet (configure in Campaign Settings)'}
                  </span>
                </div>
              </div>

              {Array.isArray(action.steps) && action.steps.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-fg-3">
                    Sequence steps ({action.steps.length})
                  </div>
                  <div className="space-y-1.5">
                    {action.steps.map((st, sIdx) => (
                      <ExpandableSequenceStep
                        key={st.step_order ?? sIdx}
                        step={st}
                        defaultOpen={sIdx === 0 && effectiveStatus === 'pending'}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Update Campaign Steps */}
          {action.type === 'update_campaign_steps' && (
            <div className="space-y-2.5">
              <DiffPreviewTable rows={action.diff_preview} />
              {Array.isArray(action.steps) && action.steps.length > 0 && (
                <div className="space-y-1.5">
                  {action.steps.map((st, sIdx) => (
                    <ExpandableSequenceStep key={st.step_order ?? sIdx} step={st} />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Manage Subsequences */}
          {action.type === 'manage_subsequences' && (
            <div className="space-y-2">
              <DiffPreviewTable rows={action.diff_preview} />
              {Array.isArray(action.operations) && action.operations.length > 0 && (
                <div className="space-y-1.5">
                  {action.operations.map((op, oIdx) => (
                    <div
                      key={oIdx}
                      className="p-2.5 rounded-lg bg-canvas border border-line text-[12px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-fg">
                          {(op.operation || 'update').toUpperCase()} · {op.name || 'Subsequence'}
                        </span>
                        <span className="font-mono text-[11px] text-brand">
                          {op.trigger_type || 'crm_status'}
                        </span>
                      </div>
                      {op.subject && <div className="text-fg-2 truncate">Subject: {op.subject}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Diff-based mutations */}
          {(action.type === 'update_campaign_settings' ||
            action.type === 'set_campaign_status' ||
            action.type === 'update_account_settings' ||
            action.type === 'lead_crm_action' ||
            action.type === 'manage_reply_agent' ||
            action.type === 'move_leads_to_campaign') && (
            <div className="space-y-2">
              <DiffPreviewTable rows={action.diff_preview} />
              {action.type === 'update_account_settings' && Array.isArray(action.emails) && (
                <div className="text-[11.5px] font-mono text-fg-2 break-all">
                  Targets: {action.emails.join(', ')}
                </div>
              )}
              {action.type === 'manage_reply_agent' && (
                <div className="text-[12px] text-fg-2">
                  Operation: <span className="font-mono text-fg">{action.operation}</span> · Mode:{' '}
                  <span className="font-mono text-fg">{action.mode || 'copilot'}</span>
                </div>
              )}
            </div>
          )}

          {/* Bulk Pause Accounts */}
          {action.type === 'bulk_pause_accounts' && (
            <div className="space-y-1.5 text-[12px]">
              <div className="font-mono text-fg-2 break-all">
                Targets ({action.emails?.length || 0}): {action.emails?.join(', ')}
              </div>
              {action.consequence_note && (
                <p className="text-warning">{action.consequence_note}</p>
              )}
            </div>
          )}

          {errorMessage && effectiveStatus === 'failed' && (
            <div className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">
              {errorMessage}
            </div>
          )}

          {executionSummary && effectiveStatus === 'executed' && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px] text-success">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{executionSummary}</span>
              </span>
              {viewRoute && onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate(viewRoute)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-2 border border-line hover:border-brand/40 text-[12px] font-medium text-brand transition-colors"
                >
                  <span>{card?.result_label || action.result_label || 'View campaign'}</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sticky Footer for Pending / Failed States */}
      {effectiveStatus === 'pending' && (onApprove || onReject || onEdit) && (
        <div className="sticky bottom-0 px-4 py-2.5 bg-surface-2/95 backdrop-blur-sm border-t border-line flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {onApprove && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onApprove}
                className="h-8 px-3.5 rounded-lg bg-brand hover:opacity-90 text-[12px] font-semibold text-white inline-flex items-center gap-1.5 transition-opacity disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Approve</span>
              </button>
            )}
            {onEdit && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onEdit}
                className="h-8 px-3 rounded-lg bg-surface border border-line hover:border-line-strong text-[12px] font-medium text-fg-2 hover:text-fg inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Pencil className="w-3 h-3" />
                <span>Edit</span>
              </button>
            )}
          </div>
          {onReject && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onReject}
              className="h-8 px-3 rounded-lg text-[12px] font-medium text-fg-3 hover:text-fg hover:bg-surface-3 transition-colors disabled:opacity-50"
            >
              Reject
            </button>
          )}
        </div>
      )}

      {effectiveStatus === 'failed' && onRetry && (
        <div className="px-4 py-2.5 bg-surface-2 border-t border-line flex items-center justify-end">
          <button
            type="button"
            onClick={onRetry}
            className="h-8 px-3 rounded-lg bg-danger/15 border border-danger/30 hover:bg-danger/25 text-[12px] font-medium text-danger inline-flex items-center gap-1.5 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Retry action</span>
          </button>
        </div>
      )}
    </div>
  );
}
