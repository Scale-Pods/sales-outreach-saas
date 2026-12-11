'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Unlink } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/email/ui/Popover';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { formatUnsubscribeLinkSnippet } from '@/lib/email/body-composer';

const DEFAULT_LINK_TEXT = 'Click here to unsubscribe';

export interface UnsubscribeLinkPopoverProps {
  editorMode: 'visual' | 'html';
  editorRef?: React.RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
  onInsert: (
    snippet: string,
    selectionRange: { start: number; end: number } | null
  ) => void;
}

export function UnsubscribeLinkPopover({
  editorMode,
  editorRef,
  disabled = false,
  onInsert,
}: UnsubscribeLinkPopoverProps) {
  const [open, setOpen] = useState(false);
  const [linkText, setLinkText] = useState(DEFAULT_LINK_TEXT);
  const [capturedRange, setCapturedRange] = useState<{ start: number; end: number } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      const ta = editorRef?.current;
      if (ta && typeof ta.selectionStart === 'number' && typeof ta.selectionEnd === 'number') {
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        setCapturedRange({ start, end });
        const selected = ta.value.slice(start, end).replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
        setLinkText(selected || DEFAULT_LINK_TEXT);
      } else {
        setCapturedRange(null);
        setLinkText(DEFAULT_LINK_TEXT);
      }
    }
    setOpen(nextOpen);
  };

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  const handleCloseAndRestoreFocus = () => {
    setOpen(false);
    requestAnimationFrame(() => {
      editorRef?.current?.focus();
    });
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanText = linkText.trim().slice(0, 80) || DEFAULT_LINK_TEXT;
    const snippet = formatUnsubscribeLinkSnippet(cleanText, editorMode, DEFAULT_LINK_TEXT);
    setOpen(false);
    onInsert(snippet, capturedRange);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <ScalePodsTooltip content="Insert unsubscribe link">
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label="Insert unsubscribe link"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-canvas border border-line hover:border-blue-500 text-[10px] text-fg-2 hover:text-fg transition-colors disabled:opacity-50"
          >
            <Unlink className="w-3 h-3 text-warning shrink-0" />
            <span>Unsubscribe link</span>
          </button>
        </PopoverTrigger>
      </ScalePodsTooltip>

      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-80 p-3.5 bg-[#141821] text-slate-100 border border-white/[0.08] shadow-2xl"
      >
        <form
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              handleCloseAndRestoreFocus();
            }
          }}
          className="space-y-3"
        >
          <div className="space-y-1">
            <label
              htmlFor="unsub-link-text-input"
              className="block text-xs font-medium text-slate-200"
            >
              Link text
            </label>
            <input
              id="unsub-link-text-input"
              ref={inputRef}
              type="text"
              maxLength={80}
              value={linkText}
              onChange={(e) => setLinkText(e.target.value)}
              placeholder={DEFAULT_LINK_TEXT}
              className="w-full h-9 px-2.5 rounded-lg bg-[#06070B] border border-white/[0.1] text-xs text-slate-100 placeholder-zinc-500 focus:outline-none focus:border-blue-500"
            />
            <p className="text-[11px] text-zinc-400">
              Resolves to a unique per-recipient opt-out URL at send time.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleCloseAndRestoreFocus}
              className="h-8 px-3 rounded-lg bg-[#1C212C] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-300 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-xs font-semibold text-white transition-colors"
            >
              Insert
            </button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
