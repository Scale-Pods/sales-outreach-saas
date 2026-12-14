'use client';

import React, { useState } from 'react';
import { ArrowUpRight, BookOpen, ChevronDown, FileText, Globe } from 'lucide-react';
import type { DrawerSourceItem } from './types';

function extractDomain(url?: string, fallback?: string): string {
  if (!url) return fallback || 'Help Center';
  if (url.startsWith('/')) return 'scalepods.ai';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return fallback || 'Help Center';
  }
}

export interface SourcesPopoverProps {
  sources: DrawerSourceItem[];
  onOpenModal?: (sources: DrawerSourceItem[], triggerEl: HTMLElement | null) => void;
}

export function SourcesPopover({ sources, onOpenModal }: SourcesPopoverProps) {
  const [expanded, setExpanded] = useState(false);

  if (!Array.isArray(sources) || sources.length === 0) return null;

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-2 border border-line hover:border-line-strong text-[11.5px] font-medium text-fg-2 hover:text-fg transition-colors tabular-nums"
      >
        <BookOpen className="w-3 h-3 text-brand shrink-0" />
        <span>Sources ({sources.length})</span>
        <ChevronDown
          className={`w-3 h-3 text-fg-3 transition-transform duration-150 ${
            expanded ? 'rotate-180' : ''
          }`}
        />
      </button>

      {expanded && (
        <div className="rounded-xl border border-line bg-surface-2/70 p-2 space-y-1.5">
          {sources.map((src, idx) => {
            const domain = src.domain || extractDomain(src.url, src.category);
            return (
              <button
                key={`${src.title}-${idx}`}
                type="button"
                onClick={(e) => onOpenModal?.([src], e.currentTarget)}
                className="w-full text-left px-2.5 py-2 rounded-lg bg-surface border border-line hover:border-brand/40 flex items-center justify-between gap-2.5 transition-colors group"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-6 h-6 rounded-md bg-surface-2 border border-line flex items-center justify-center text-fg-3 shrink-0">
                    {src.url?.startsWith('http') ? (
                      <Globe className="w-3.5 h-3.5 text-brand" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-brand" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-fg truncate">
                      {src.title}
                    </div>
                    <div className="text-[11px] text-fg-3 truncate">
                      {domain}
                      {src.category ? ` · ${src.category}` : ''}
                    </div>
                  </div>
                </div>
                <ArrowUpRight className="w-3.5 h-3.5 text-fg-3 group-hover:text-brand shrink-0" />
              </button>
            );
          })}
          {onOpenModal && sources.length > 1 && (
            <button
              type="button"
              onClick={(e) => onOpenModal(sources, e.currentTarget)}
              className="w-full py-1 text-center text-[11px] font-medium text-brand hover:underline"
            >
              Read all {sources.length} sources in reader
            </button>
          )}
        </div>
      )}
    </div>
  );
}
