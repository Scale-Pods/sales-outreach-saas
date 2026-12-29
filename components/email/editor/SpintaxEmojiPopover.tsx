'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Plus, Search, Smile, Trash2 } from 'lucide-react';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/email/ui/Popover';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { CURATED_OUTREACH_EMOJIS, usePopoverFocusRestore } from './editor-utils';

export interface SpintaxEmojiPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isSubjectMode?: boolean;
  initialFirstOption?: string;
  triggerTabIndex?: number;
  onTriggerKeyDown?: React.KeyboardEventHandler<HTMLButtonElement>;
  compact?: boolean;
  iconOnly?: boolean;
  anchorOnly?: boolean;
  onInsert: (snippet: string) => void;
  onCancelFocusRestore: () => void;
}

function hasBalancedBraces(opt: string): boolean {
  let depth = 0;
  for (const ch of opt) {
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0 && !opt.includes('|');
}

export function SpintaxEmojiPopover({
  open,
  onOpenChange,
  isSubjectMode = false,
  initialFirstOption = '',
  triggerTabIndex,
  onTriggerKeyDown,
  compact = false,
  iconOnly = false,
  anchorOnly = false,
  onInsert,
  onCancelFocusRestore,
}: SpintaxEmojiPopoverProps) {
  const [tab, setTab] = useState<'spintax' | 'emoji'>('spintax');
  const [options, setOptions] = useState<string[]>(['Hi', 'Hello', 'Hey']);
  const [emojiSearch, setEmojiSearch] = useState('');
  const firstOptionRef = useRef<HTMLInputElement | null>(null);
  const emojiSearchRef = useRef<HTMLInputElement | null>(null);
  const { closeAndRestoreField, markActionInsert, popoverFocusProps } = usePopoverFocusRestore(
    open,
    onOpenChange,
    onCancelFocusRestore
  );

  useEffect(() => {
    if (!open) return;
    const cleanInitial = initialFirstOption.replace(/[\r\n]+/g, ' ').trim();
    if (cleanInitial) {
      setOptions([cleanInitial, '']);
    } else {
      setOptions(['Hi', 'Hello', 'Hey']);
    }
    setEmojiSearch('');
    setTab('spintax');
    const raf = requestAnimationFrame(() => {
      firstOptionRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, initialFirstOption]);

  useEffect(() => {
    if (!open) return;
    if (tab === 'emoji') {
      requestAnimationFrame(() => emojiSearchRef.current?.focus());
    }
  }, [tab, open]);

  const trimmedOptions = useMemo(() => options.map((o) => o.trim()), [options]);
  const hasEmptyOption = trimmedOptions.some((o) => o.length === 0);
  const hasInvalidSyntax = trimmedOptions.some((o) => !hasBalancedBraces(o));
  const spintaxValid = trimmedOptions.length >= 2 && !hasEmptyOption && !hasInvalidSyntax;
  const spintaxPreview = `{${trimmedOptions.join('|')}}`;

  const filteredEmojis = useMemo(() => {
    const q = emojiSearch.trim().toLowerCase();
    if (!q) return CURATED_OUTREACH_EMOJIS;
    return CURATED_OUTREACH_EMOJIS.filter(
      (e) => e.name.toLowerCase().includes(q) || e.keywords.toLowerCase().includes(q)
    );
  }, [emojiSearch]);

  const handleClose = () => {
    closeAndRestoreField();
  };

  const handleInsertSpintax = (e: React.FormEvent) => {
    e.preventDefault();
    if (!spintaxValid) return;
    markActionInsert();
    onOpenChange(false);
    onInsert(spintaxPreview);
  };

  const triggerTooltip = isSubjectMode
    ? 'Spintax & emoji (emojis in subjects can affect deliverability)'
    : 'Spintax & emoji';

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {anchorOnly ? (
        <PopoverAnchor asChild>
          <span className="inline-block w-0 h-6 pointer-events-none" aria-hidden="true" />
        </PopoverAnchor>
      ) : (
        <ScalePodsTooltip content={triggerTooltip}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-toolbar-item="true"
              tabIndex={triggerTabIndex}
              onKeyDown={onTriggerKeyDown}
              aria-label="Insert spintax or emoji"
              className="inline-flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-transparent hover:bg-tint/[0.06] text-xs font-medium text-fg-2 hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand"
            >
              <Smile className="w-3.5 h-3.5 text-warning shrink-0" />
              {!compact && !iconOnly && (
                <span className="hidden xl:inline">Spintax &amp; Emoji</span>
              )}
            </button>
          </PopoverTrigger>
        </ScalePodsTooltip>
      )}

      <PopoverContent
        align="end"
        sideOffset={6}
        {...popoverFocusProps}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            handleClose();
          }
        }}
        className="w-80 p-3.5 bg-surface text-fg border border-line shadow-2xl space-y-3"
      >
        <div
          role="tablist"
          aria-label="Spintax or emoji picker"
          className="grid grid-cols-2 rounded-lg bg-canvas border border-line p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'spintax'}
            onClick={() => setTab('spintax')}
            className={`h-7 rounded-md text-xs font-medium transition-colors ${
              tab === 'spintax' ? 'bg-brand-solid text-white' : 'text-fg-3 hover:text-fg'
            }`}
          >
            Spintax
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'emoji'}
            onClick={() => setTab('emoji')}
            className={`h-7 rounded-md text-xs font-medium transition-colors ${
              tab === 'emoji' ? 'bg-brand-solid text-white' : 'text-fg-3 hover:text-fg'
            }`}
          >
            Emoji
          </button>
        </div>

        {tab === 'spintax' ? (
          <form onSubmit={handleInsertSpintax} className="space-y-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-fg-2 font-medium">Spintax options</span>
              <span className="px-2 py-0.5 rounded bg-surface-2 border border-line text-warning font-mono tabular-nums">
                {trimmedOptions.filter(Boolean).length} variants
              </span>
            </div>

            <div className="max-h-44 overflow-y-auto space-y-1.5 pr-0.5">
              {options.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    ref={idx === 0 ? firstOptionRef : undefined}
                    type="text"
                    value={opt}
                    onChange={(e) => {
                      const next = [...options];
                      next[idx] = e.target.value;
                      setOptions(next);
                    }}
                    placeholder={`Option ${idx + 1}`}
                    aria-label={`Spintax option ${idx + 1}`}
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-canvas border border-line text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setOptions(options.filter((_, i) => i !== idx))}
                      aria-label={`Remove option ${idx + 1}`}
                      className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-surface-2 hover:bg-danger/15 text-fg-3 hover:text-danger border border-line shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {options.length < 8 && (
              <button
                type="button"
                onClick={() => setOptions([...options, ''])}
                className="inline-flex items-center gap-1 text-[11px] text-brand hover:underline font-medium"
              >
                <Plus className="w-3 h-3" />
                <span>Add option</span>
              </button>
            )}

            {hasEmptyOption && (
              <p className="text-[11px] text-danger" role="alert">
                Fill or remove empty Spintax options before inserting.
              </p>
            )}
            {hasInvalidSyntax && (
              <p className="text-[11px] text-danger" role="alert">
                Options must have balanced braces and cannot contain raw &quot;|&quot; characters.
              </p>
            )}

            <div className="px-2.5 py-1.5 rounded bg-canvas border border-line text-[11px] font-mono text-fg-2 truncate">
              {spintaxPreview}
            </div>

            <div className="flex items-center justify-end gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleClose}
                className="h-8 px-3 rounded-lg bg-surface-2 hover:bg-tint/[0.08] border border-line text-xs text-fg-2 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!spintaxValid}
                className="h-8 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-45 text-xs font-semibold text-white transition-colors"
              >
                Insert
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-2.5">
            {isSubjectMode && (
              <div className="flex items-start gap-2 p-2 rounded-lg bg-warning/10 border border-transparent text-[11px] text-warning leading-relaxed">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>Emojis in subject lines can reduce deliverability in cold outreach.</span>
              </div>
            )}

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={emojiSearchRef}
                type="text"
                value={emojiSearch}
                onChange={(e) => setEmojiSearch(e.target.value)}
                placeholder="Search emojis..."
                aria-label="Search emojis"
                className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-canvas border border-line text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
              />
            </div>

            <div className="grid grid-cols-8 gap-1">
              {filteredEmojis.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  title={item.name}
                  aria-label={`Insert ${item.name} emoji`}
                  onClick={() => {
                    markActionInsert();
                    onOpenChange(false);
                    onInsert(item.emoji);
                  }}
                  className="h-8 rounded-md bg-canvas hover:bg-surface-2 border border-line hover:border-brand/40 text-base flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand"
                >
                  {item.emoji}
                </button>
              ))}
              {filteredEmojis.length === 0 && (
                <p className="col-span-8 text-xs text-fg-3 text-center py-3">
                  No matching emojis.
                </p>
              )}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
