'use client';

import React from 'react';
import { Compass, MessageSquare, Zap } from 'lucide-react';

export interface SuggestedChipsProps {
  suggestions: string[];
  onSelect: (prompt: string) => void;
  disabled?: boolean;
  hidden?: boolean;
}

function getSuggestionIcon(text: string) {
  const lower = text.toLowerCase();
  if (/^(open|go to|view|take me|navigate)\b/.test(lower)) {
    return Compass;
  }
  if (/^(reconnect|fix|raise|pause|resume|import|create|draft|run|check|verify)\b/.test(lower)) {
    return Zap;
  }
  return MessageSquare;
}

export function SuggestedChips({
  suggestions,
  onSelect,
  disabled = false,
  hidden = false,
}: SuggestedChipsProps) {
  const items = Array.isArray(suggestions) ? suggestions.slice(0, 3) : [];
  if (hidden || items.length === 0) return null;

  return (
    <div className="pt-1.5 space-y-1.5 animate-fade-in motion-reduce:animate-none">
      <div className="text-[11px] font-medium uppercase tracking-wider text-fg-4">
        Suggested next steps
      </div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((promptStr, idx) => {
          const Icon = getSuggestionIcon(promptStr);
          return (
            <button
              key={idx}
              type="button"
              disabled={disabled}
              onClick={() => onSelect(promptStr)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-2/80 border border-line hover:border-brand/40 hover:bg-surface-2 text-[12px] text-fg-2 hover:text-fg text-left transition-colors disabled:opacity-50 max-w-full"
            >
              <Icon className="w-3 h-3 text-brand shrink-0" />
              <span className="truncate">{promptStr}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
