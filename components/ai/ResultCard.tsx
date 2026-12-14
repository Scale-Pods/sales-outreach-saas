'use client';

import React from 'react';
import { ArrowRight, CheckCircle2, Compass } from 'lucide-react';

export interface ResultMetric {
  label: string;
  value: string;
}

export interface ResultCardProps {
  title: string;
  summary?: string;
  metrics?: ResultMetric[];
  navActions?: Array<{ route: string; label: string; reason?: string }>;
  onNavigate: (route: string) => void;
}

export function ResultCard({
  title,
  summary,
  metrics,
  navActions = [],
  onNavigate,
}: ResultCardProps) {
  if (!title && navActions.length === 0 && (!metrics || metrics.length === 0)) {
    return null;
  }

  return (
    <div className="rounded-xl border border-line bg-surface-2/60 p-3.5 space-y-2.5 text-left">
      {title && (
        <div className="flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-semibold text-fg">{title}</div>
            {summary && <p className="text-[12.5px] text-fg-2 leading-relaxed">{summary}</p>}
          </div>
        </div>
      )}

      {Array.isArray(metrics) && metrics.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {metrics.map((m, idx) => (
            <div
              key={`${m.label}-${idx}`}
              className="rounded-lg border border-line bg-canvas px-2.5 py-2 min-w-0"
            >
              <div className="text-[11px] text-fg-3 truncate">{m.label}</div>
              <div className="text-[13px] font-semibold text-fg tabular-nums truncate">
                {m.value}
              </div>
            </div>
          ))}
        </div>
      )}

      {navActions.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-0.5">
          {navActions.map((nav, idx) => (
            <button
              key={`${nav.route}-${idx}`}
              type="button"
              onClick={() => onNavigate(nav.route)}
              title={nav.reason || nav.route}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-surface border border-line hover:border-brand/50 text-[12px] font-medium text-fg transition-colors group"
            >
              <Compass className="w-3.5 h-3.5 text-brand shrink-0" />
              <span>{nav.label}</span>
              <ArrowRight className="w-3 h-3 text-fg-3 group-hover:text-brand transition-transform group-hover:translate-x-0.5" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
