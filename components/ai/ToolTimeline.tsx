'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type { StreamStepItem } from './types';

function formatDuration(ms?: number): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function JsonCollapsible({ label, data }: { label: string; data: unknown }) {
  const [open, setOpen] = useState(false);
  const [expandedFull, setExpandedFull] = useState(false);
  const [copied, setCopied] = useState(false);

  if (data === undefined || data === null) return null;
  const pretty = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  const lines = pretty.split('\n');
  const isLong = lines.length > 10 || pretty.length > 500;
  const displayed = isLong && !expandedFull ? `${lines.slice(0, 10).join('\n')}\n…` : pretty;

  return (
    <div className="rounded-lg border border-line bg-canvas overflow-hidden">
      <div className="flex items-center justify-between px-2.5 py-1 bg-surface-2 border-b border-line">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-fg-2 hover:text-fg"
        >
          <ChevronRight
            className={`w-3 h-3 transition-transform duration-150 ${open ? 'rotate-90' : ''}`}
          />
          <span>{label}</span>
        </button>
        {open && (
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(pretty).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 1400);
            }}
            className="inline-flex items-center gap-1 text-[10px] text-fg-3 hover:text-fg"
          >
            {copied ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        )}
      </div>
      {open && (
        <div className="p-2.5 space-y-1.5">
          <pre className="text-[11px] font-mono text-fg-2 overflow-x-auto leading-relaxed whitespace-pre-wrap break-all">
            {displayed}
          </pre>
          {isLong && (
            <button
              type="button"
              onClick={() => setExpandedFull((v) => !v)}
              className="text-[11px] text-brand hover:underline font-medium"
            >
              {expandedFull ? 'Show less' : `Show more (${lines.length} lines)`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ToolCallRow({
  step,
  onRetry,
}: {
  step: StreamStepItem;
  onRetry?: (step: StreamStepItem) => void;
}) {
  const [expanded, setExpanded] = useState(step.status === 'failed');
  const [showTechError, setShowTechError] = useState(false);
  const hasDetails =
    step.input !== undefined || step.output !== undefined || Boolean(step.error);
  const durationLabel = formatDuration(step.durationMs);

  return (
    <div className="relative pl-5 py-1">
      {/* Timeline dot */}
      <span className="absolute left-0 top-2 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-surface border border-line">
        {step.status === 'running' ? (
          <Loader2 className="w-2.5 h-2.5 text-brand animate-spin" />
        ) : step.status === 'failed' ? (
          <AlertCircle className="w-2.5 h-2.5 text-danger" />
        ) : step.status === 'blocked' ? (
          <AlertTriangle className="w-2.5 h-2.5 text-warning" />
        ) : (
          <CheckCircle2 className="w-2.5 h-2.5 text-success" />
        )}
      </span>

      <div className="flex items-center justify-between gap-2 min-w-0">
        <button
          type="button"
          disabled={!hasDetails}
          onClick={() => hasDetails && setExpanded((v) => !v)}
          className={`flex items-center gap-1.5 min-w-0 text-left text-[12px] ${
            hasDetails ? 'hover:text-fg cursor-pointer' : 'cursor-default'
          } ${
            step.status === 'failed'
              ? 'text-danger font-medium'
              : step.status === 'running'
              ? 'text-fg font-medium'
              : 'text-fg-2'
          }`}
        >
          <span className="truncate">{step.label}</span>
          {hasDetails && (
            <ChevronRight
              className={`w-3 h-3 text-fg-3 shrink-0 transition-transform duration-150 ${
                expanded ? 'rotate-90' : ''
              }`}
            />
          )}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {durationLabel && (
            <span className="text-[11px] font-mono tabular-nums text-fg-3">
              {durationLabel}
            </span>
          )}
          {step.status === 'failed' && onRetry && (
            <button
              type="button"
              onClick={() => onRetry(step)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-danger/10 border border-danger/30 text-[11px] font-medium text-danger hover:bg-danger/20 transition-colors"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              Retry
            </button>
          )}
        </div>
      </div>

      {expanded && hasDetails && (
        <div className="mt-1.5 space-y-1.5">
          {step.error && (
            <div className="rounded-lg border border-danger/30 bg-danger/10 px-2.5 py-2 text-[11.5px] text-danger space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span>Tool call failed.</span>
                <button
                  type="button"
                  onClick={() => setShowTechError((v) => !v)}
                  className="text-[11px] underline text-fg-2 hover:text-fg"
                >
                  {showTechError ? 'Hide details' : 'Technical details'}
                </button>
              </div>
              {showTechError && (
                <pre className="text-[11px] font-mono text-danger/90 whitespace-pre-wrap break-all pt-1 border-t border-danger/20">
                  {step.error}
                </pre>
              )}
            </div>
          )}
          <JsonCollapsible label="Input" data={step.input} />
          <JsonCollapsible label="Output" data={step.output} />
        </div>
      )}
    </div>
  );
}

export interface ToolTimelineProps {
  steps: Array<string | StreamStepItem>;
  isStreaming?: boolean;
  totalDurationMs?: number;
  defaultExpanded?: boolean;
  onRetryStep?: (step: StreamStepItem) => void;
}

export function ToolTimeline({
  steps,
  isStreaming = false,
  totalDurationMs,
  defaultExpanded,
  onRetryStep,
}: ToolTimelineProps) {
  const normalized: StreamStepItem[] = steps.map((s) =>
    typeof s === 'string' ? { label: s, status: 'done' } : s
  );

  const hasRunning = normalized.some((s) => s.status === 'running');
  const hasFailed = normalized.some((s) => s.status === 'failed');
  const [expanded, setExpanded] = useState<boolean>(
    defaultExpanded ?? (isStreaming || hasRunning || hasFailed)
  );
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isStreaming && !hasRunning) {
      if (defaultExpanded === undefined && !hasFailed) {
        setExpanded(false);
      }
      return;
    }
    const start = Date.now();
    const timer = setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 250);
    return () => clearInterval(timer);
  }, [isStreaming, hasRunning, hasFailed, defaultExpanded]);

  if (normalized.length === 0) return null;

  const computedTotalMs =
    totalDurationMs ??
    normalized.reduce((acc, s) => acc + (typeof s.durationMs === 'number' ? s.durationMs : 0), 0);
  const displayDuration = hasRunning
    ? formatDuration(elapsedMs)
    : computedTotalMs > 0
    ? formatDuration(computedTotalMs)
    : null;

  const activeStep = normalized.find((s) => s.status === 'running');
  const primarySummary = (normalized[0]?.label || 'Completed')
    .replace(/\.{3}|…$/g, '')
    .trim();

  return (
    <div className="my-1 rounded-xl border border-line bg-surface-2/70 overflow-hidden transition-colors">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[12px] text-fg-2 hover:text-fg transition-colors"
      >
        <span className="inline-flex items-center gap-2 min-w-0 font-medium">
          {hasRunning ? (
            <Loader2 className="w-3.5 h-3.5 text-brand animate-spin shrink-0" />
          ) : hasFailed ? (
            <AlertCircle className="w-3.5 h-3.5 text-danger shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
          )}
          <span className="truncate">
            {hasRunning
              ? activeStep?.label || 'Working…'
              : hasFailed
              ? `Action failed · ${normalized.length} ${normalized.length === 1 ? 'step' : 'steps'}`
              : `${primarySummary} · ${normalized.length} ${normalized.length === 1 ? 'step' : 'steps'}`}
          </span>
          {displayDuration && (
            <span className="text-[11px] font-mono tabular-nums text-fg-3 shrink-0">
              · {displayDuration}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-fg-3 shrink-0 transition-transform duration-200 ${
            expanded ? 'rotate-180' : ''
          }`}
        />
      </button>

      {expanded && (
        <div className="px-3 pb-2.5 pt-1 border-t border-line/70 relative">
          <div className="absolute left-[18px] top-3 bottom-3 w-px bg-line" aria-hidden="true" />
          <div className="space-y-0.5">
            {normalized.map((step, idx) => (
              <ToolCallRow
                key={step.id || `step-${idx}`}
                step={step}
                onRetry={onRetryStep}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
