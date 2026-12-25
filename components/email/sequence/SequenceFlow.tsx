'use client';

/**
 * The email sequence as a flow, top to bottom: who gets it, which inboxes send it, when it may send,
 * then each email with the wait before it. Every node opens its settings beside the flow. Follow-ups
 * can be dragged (or moved with the arrows, or Alt + arrow keys) while nothing has been sent.
 */
import React, { Fragment, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarClock,
  CircleCheck,
  Clock,
  Copy,
  CornerDownRight,
  GripVertical,
  Mail,
  Plus,
  Settings2,
  Trash2,
  Users,
  Zap,
  Inbox,
} from 'lucide-react';
import { htmlToEditableText } from '@/lib/email/body-composer';
import { formatStepScheduleBadge } from '@/lib/email/schedule-engine';
import type { SupabaseCampaignStep } from '../SupabaseCampaignsView';
import { firstChoice, stepDays, type Issue } from './sequence-model';

export type FlowFocus = 'step' | 'leads' | 'inboxes' | 'schedule';

export interface FlowNodeInfo {
  title: string;
  detail: string;
  warn?: boolean;
}

interface SequenceFlowProps {
  steps: SupabaseCampaignStep[];
  timezone: string;
  focus: FlowFocus;
  stepIndex: number;
  variantIndex: number;
  leads: FlowNodeInfo;
  inboxes: FlowNodeInfo;
  schedule: FlowNodeInfo;
  issues: Issue[];
  /** where a wait would end on a day this campaign doesn't send */
  notes: (string | null)[];
  end: string;
  subsequenceCount: number;
  adding: boolean;
  /** empty when emails can be re-ordered, otherwise why not */
  moveBlocked: string;
  busy: boolean;
  onFocus: (focus: FlowFocus) => void;
  onSelectStep: (index: number, variant: number) => void;
  onAddStep: () => void;
  onDuplicate: (index: number) => void;
  onDelete: (step: SupabaseCampaignStep, order: number, e: React.MouseEvent) => void;
  onMove: (from: number, to: number) => void;
  onWait: (index: number, wait: { delay_days?: number; delay_hours?: number }) => void;
  onOpenTiming: (index: number) => void;
  onSubsequences: () => void;
}

export function SequenceFlow({
  steps,
  timezone,
  focus,
  stepIndex,
  variantIndex,
  leads,
  inboxes,
  schedule,
  issues,
  notes,
  end,
  subsequenceCount,
  adding,
  moveBlocked,
  busy,
  onFocus,
  onSelectStep,
  onAddStep,
  onDuplicate,
  onDelete,
  onMove,
  onWait,
  onOpenTiming,
  onSubsequences,
}: SequenceFlowProps) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const movable = !moveBlocked && !busy && steps.length > 1;
  const days = stepDays(steps);

  const finish = () => {
    setDragFrom(null);
    setOver(null);
  };

  return (
    <div
      className="rounded-2xl border border-line px-3 py-5 sm:px-5"
      style={{ backgroundImage: 'radial-gradient(rgb(var(--tint) / 0.13) 1px, transparent 1px)', backgroundSize: '18px 18px' }}
    >
      <div className="mx-auto flex w-full max-w-[420px] flex-col items-stretch">
        <SetupNode icon={Users} {...leads} active={focus === 'leads'} onClick={() => onFocus('leads')} />
        <Line center />
        <SetupNode icon={Inbox} {...inboxes} active={focus === 'inboxes'} onClick={() => onFocus('inboxes')} />
        <Line center />
        <SetupNode icon={CalendarClock} {...schedule} active={focus === 'schedule'} onClick={() => onFocus('schedule')} />

        {steps.map((step, i) => {
          const selected = focus === 'step' && stepIndex === i;
          const variants = step.variants || [];
          const shown = variants[selected ? variantIndex : 0] || variants[0];
          const issue = issues.find((x) => x.target.kind === 'step' && x.target.index === i);
          const sameThread = i > 0 && !shown?.subject?.trim();
          const snippet = firstChoice(htmlToEditableText(shown?.body || ''))
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const where = [days[i] !== null ? `Day ${days[i]}` : null, `Step ${i + 1}`, i === 0 ? 'First email' : 'Follow-up']
            .filter(Boolean)
            .join(' · ');
          const onKey = (e: KeyboardEvent) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectStep(i, 0);
            }
            if (e.altKey && movable && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              const to = i + (e.key === 'ArrowUp' ? -1 : 1);
              if (to >= 0 && to < steps.length) {
                e.preventDefault();
                onMove(i, to);
              }
            }
          };
          const dropHere = {
            onDragOver: (e: DragEvent) => {
              if (dragFrom === null || dragFrom === i) return;
              e.preventDefault();
              if (over !== i) setOver(i);
            },
            onDragLeave: (e: DragEvent) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            },
            onDrop: (e: DragEvent) => {
              e.preventDefault();
              if (dragFrom !== null && dragFrom !== i) onMove(dragFrom, i);
              finish();
            },
          };
          return (
            <Fragment key={step.id}>
              <Line center />
              {i > 0 && (
                <>
                  <Wait step={step} index={i} timezone={timezone} onWait={onWait} onOpen={() => onOpenTiming(i)} />
                  <Line center />
                </>
              )}
              <div
                role="button"
                tabIndex={0}
                aria-current={selected ? 'step' : undefined}
                aria-label={`${where}: ${shown?.subject || (sameThread ? 'reply in the same thread' : 'no subject yet')}`}
                draggable={movable}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('application/x-email-step', String(i));
                  setTimeout(() => setDragFrom(i), 0);
                }}
                onDragEnd={finish}
                {...dropHere}
                onClick={() => onSelectStep(i, selected ? variantIndex : 0)}
                onKeyDown={onKey}
                className={`group relative cursor-pointer rounded-2xl border bg-surface p-3.5 text-left shadow-sm outline-none transition-all duration-200 hover:shadow-md focus-visible:ring-2 focus-visible:ring-brand/50 ${
                  selected || over === i ? 'border-brand ring-[3px] ring-brand/15' : issue ? 'border-warning/60' : 'border-line hover:border-tint/[0.22]'
                } ${over === i ? 'border-dashed' : ''} ${dragFrom === i ? 'opacity-40' : ''}`}
              >
                <div className="flex items-start gap-2.5">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      selected ? 'bg-brand-solid text-white' : 'bg-brand/10 text-brand'
                    }`}
                  >
                    {sameThread ? <CornerDownRight className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-medium text-fg-3 tabular-nums">{where}</p>
                    <p className={`truncate text-[13.5px] font-semibold ${shown?.subject ? 'text-fg' : 'text-fg-3'}`}>
                      {shown?.subject || (sameThread ? 'Reply in the same thread' : 'No subject yet')}
                    </p>
                  </div>
                  {movable && (
                    <GripVertical className="mt-1 h-4 w-4 shrink-0 cursor-grab text-fg-3 opacity-50 group-hover:opacity-100" aria-hidden="true" />
                  )}
                </div>

                {variants.length > 1 ? (
                  <div className="mt-2.5 space-y-0.5">
                    {variants.map((v, vi) => (
                      <button
                        key={v.id || vi}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectStep(i, vi);
                        }}
                        className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors ${
                          selected && variantIndex === vi ? 'bg-brand/[0.1]' : 'hover:bg-surface-2'
                        }`}
                      >
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-surface-3 text-[10px] font-semibold text-fg-2">
                          {String.fromCharCode(65 + vi)}
                        </span>
                        <span className={`min-w-0 flex-1 truncate text-xs ${v.subject ? 'text-fg-2' : 'italic text-fg-3'}`}>
                          {v.subject || (i > 0 ? 'Same thread' : 'No subject yet')}
                        </span>
                        <span className="shrink-0 text-[10px] tabular-nums text-fg-3">
                          {v.auto_winner_at ? 'Winner · ' : ''}
                          {Number(v.weight) === 0 ? 'Off' : `${v.weight}%`}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  snippet && <p className="mt-2 line-clamp-2 break-words text-xs leading-[18px] text-fg-3">{snippet}</p>
                )}

                {notes[i] && (
                  <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-warning" title="Estimated for a lead who starts today. The send moves to the next day this campaign sends on.">
                    <Clock className="mt-[2px] h-3 w-3 shrink-0" />
                    <span>{notes[i]}</span>
                  </p>
                )}

                <div className="mt-2.5 flex min-h-[28px] items-center gap-1.5">
                  {issue ? (
                    <span className="flex min-w-0 items-center gap-1 text-[11px] text-warning">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span className="truncate">{issue.text.replace(/^Step \d+(, version [A-Z])?: /, (_m, v) => (v ? `${v.slice(2)}: ` : ''))}</span>
                    </span>
                  ) : (
                    step.text_only && <span className="rounded-md bg-surface-3 px-1.5 py-0.5 text-[10px] font-medium text-fg-2">Plain text</span>
                  )}
                  <span className="ml-auto flex shrink-0 gap-0.5 opacity-70 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    {!moveBlocked && steps.length > 1 && (
                      <>
                        <NodeAction icon={ArrowUp} label={`Move step ${i + 1} up`} disabled={!movable || i === 0} onClick={() => onMove(i, i - 1)} />
                        <NodeAction icon={ArrowDown} label={`Move step ${i + 1} down`} disabled={!movable || i === steps.length - 1} onClick={() => onMove(i, i + 1)} />
                      </>
                    )}
                    <NodeAction icon={Copy} label={`Copy step ${i + 1} to the end`} disabled={busy || adding} onClick={() => onDuplicate(i)} />
                    {steps.length > 1 && (
                      <NodeAction icon={Trash2} label={`Delete step ${i + 1}`} danger disabled={busy} onClick={(e) => onDelete(step, i + 1, e)} />
                    )}
                  </span>
                </div>
              </div>
            </Fragment>
          );
        })}

        <Line center />
        <button
          type="button"
          onClick={onAddStep}
          disabled={adding || busy}
          className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-line bg-surface py-2.5 text-xs font-semibold text-fg-2 transition-colors hover:border-brand/60 hover:text-fg disabled:cursor-wait disabled:opacity-60"
        >
          <Plus className="h-3.5 w-3.5 text-brand" />
          <span>Add step</span>
        </button>
        <Line center />
        <div className="mx-auto flex max-w-full items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2 text-xs text-fg-2">
          <CircleCheck className="h-3.5 w-3.5 shrink-0 text-success" />
          <span className="min-w-0">{end}</span>
        </div>
        <button
          type="button"
          onClick={onSubsequences}
          className="mx-auto mt-2 flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] text-fg-3 transition-colors hover:text-fg"
        >
          <Zap className="h-3 w-3" />
          {subsequenceCount
            ? `${subsequenceCount} subsequence${subsequenceCount === 1 ? '' : 's'} can follow a reply or click`
            : 'Add a subsequence for replies or clicks'}
        </button>
        {moveBlocked && steps.length > 1 && <p className="mt-2 text-center text-[11px] text-fg-3">{moveBlocked}</p>}
      </div>
    </div>
  );
}

const Line = ({ center }: { center?: boolean }) => <span className={`block h-3.5 w-px bg-tint/[0.2] ${center ? 'mx-auto' : ''}`} aria-hidden="true" />;

function SetupNode({
  icon: Icon,
  title,
  detail,
  warn,
  active,
  onClick,
}: FlowNodeInfo & { icon: typeof Users; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-2xl border bg-surface px-3.5 py-2.5 text-left shadow-sm transition-all duration-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 ${
        active ? 'border-brand ring-[3px] ring-brand/15' : warn ? 'border-warning/60' : 'border-line hover:border-tint/[0.22]'
      }`}
    >
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${warn ? 'bg-warning/10 text-warning' : 'bg-surface-3 text-fg-2'}`}>
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-fg">{title}</span>
        <span className={`line-clamp-2 text-[11.5px] leading-[16px] ${warn ? 'text-warning' : 'text-fg-3'}`}>{detail}</span>
      </span>
      <Settings2 className="h-3.5 w-3.5 shrink-0 text-fg-3" aria-hidden="true" />
    </button>
  );
}

/** The wait before a follow-up, changed in place. Days and hours, or a fixed date, are set beside the flow. */
function Wait({
  step,
  index,
  timezone,
  onWait,
  onOpen,
}: {
  step: SupabaseCampaignStep;
  index: number;
  timezone: string;
  onWait: SequenceFlowProps['onWait'];
  onOpen: () => void;
}) {
  const box = 'h-6 w-11 rounded-md border border-line bg-canvas text-center text-xs tabular-nums text-fg outline-none focus:border-brand';
  const number = (value: string, max: number) => Math.max(0, Math.min(max, Math.floor(Number(value)) || 0));
  return (
    <div className="mx-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs text-fg-2">
      {step.schedule_mode === 'relative' ? (
        <>
          <Clock className="h-3 w-3 shrink-0 text-fg-3" />
          Wait
          <input
            type="number"
            min={0}
            max={90}
            value={step.delay_days || 0}
            onFocus={(e) => e.target.select()}
            onChange={(e) => onWait(index, { delay_days: number(e.target.value, 90) })}
            className={box}
            aria-label={`Days to wait before step ${index + 1}`}
          />
          {step.delay_days === 1 ? 'day' : 'days'}
          <input
            type="number"
            min={0}
            max={23}
            value={step.delay_hours || 0}
            onFocus={(e) => e.target.select()}
            onChange={(e) => onWait(index, { delay_hours: number(e.target.value, 23) })}
            className={box}
            aria-label={`Hours to wait before step ${index + 1}`}
          />
          {step.delay_hours === 1 ? 'hour' : 'hours'}
          {step.delay_minutes ? ` ${step.delay_minutes} min` : ''}
          <button
            type="button"
            onClick={onOpen}
            title="Set sending days or a date instead"
            aria-label={`Set sending days or a date for step ${index + 1}`}
            className="-mr-1.5 flex h-6 w-6 items-center justify-center rounded-full text-fg-3 hover:bg-tint/[0.07] hover:text-fg"
          >
            <Settings2 className="h-3 w-3" />
          </button>
        </>
      ) : (
        <button type="button" onClick={onOpen} className="flex min-w-0 items-center gap-1.5 hover:text-fg" aria-label={`Change when step ${index + 1} sends`}>
          <CalendarClock className="h-3 w-3 shrink-0 text-brand" />
          <span className="truncate">{formatStepScheduleBadge(step, timezone)}</span>
        </button>
      )}
    </div>
  );
}

function NodeAction({
  icon: Icon,
  label,
  disabled,
  danger,
  onClick,
}: {
  icon: typeof Copy;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: (e: React.MouseEvent) => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      className={`flex h-7 w-7 items-center justify-center rounded-lg text-fg-3 transition-colors hover:bg-tint/[0.07] disabled:pointer-events-none disabled:opacity-30 ${
        danger ? 'hover:text-danger' : 'hover:text-fg'
      }`}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}
