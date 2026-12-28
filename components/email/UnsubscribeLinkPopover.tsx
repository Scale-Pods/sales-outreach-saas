'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Unlink } from 'lucide-react';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/email/ui/Popover';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { formatUnsubscribeLinkSnippet } from '@/lib/email/body-composer';
import { usePopoverFocusRestore } from '@/components/email/editor/editor-utils';

const DEFAULT_LINK_TEXT = 'Click here to unsubscribe';

export interface UnsubscribeLinkPopoverProps {
  editorMode: 'visual' | 'html';
  editorRef?: React.RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  externalSelectionRange?: { start: number; end: number } | null;
  triggerTabIndex?: number;
  onTriggerKeyDown?: React.KeyboardEventHandler<HTMLButtonElement>;
  triggerRef?: React.Ref<HTMLButtonElement>;
  compact?: boolean;
  anchorOnly?: boolean;
  onInsert: (
    snippet: string,
    selectionRange: { start: number; end: number } | null
  ) => void;
}

export function UnsubscribeLinkPopover({
  editorMode,
  editorRef,
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  externalSelectionRange,
  triggerTabIndex,
  onTriggerKeyDown,
  triggerRef,
  compact = false,
  anchorOnly = false,
  onInsert,
}: UnsubscribeLinkPopoverProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const [linkText, setLinkText] = useState(DEFAULT_LINK_TEXT);
  const [small, setSmall] = useState(true);
  const [capturedRange, setCapturedRange] = useState<{ start: number; end: number } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const captureCurrentSelection = () => {
    const ta = editorRef?.current;
    if (externalSelectionRange) {
      setCapturedRange(externalSelectionRange);
      const selected =
        ta?.value
          ?.slice(externalSelectionRange.start, externalSelectionRange.end)
          .replace(/[\r\n]+/g, ' ')
          .trim()
          .slice(0, 80) || '';
      setLinkText(selected || DEFAULT_LINK_TEXT);
      return;
    }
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
  };

  const setPopoverOpen = (nextOpen: boolean) => {
    if (!isControlled) {
      setInternalOpen(nextOpen);
    }
    onOpenChange?.(nextOpen);
  };

  const { closeAndRestoreField, markActionInsert, popoverFocusProps } = usePopoverFocusRestore(
    open,
    setPopoverOpen,
    () => requestAnimationFrame(() => editorRef?.current?.focus())
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      captureCurrentSelection();
    }
    setPopoverOpen(nextOpen);
  };

  useEffect(() => {
    if (!open) return;
    if (isControlled) {
      captureCurrentSelection();
    }
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleCloseAndRestoreFocus = () => {
    closeAndRestoreField();
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanText = linkText.trim().slice(0, 80) || DEFAULT_LINK_TEXT;
    const snippet = formatUnsubscribeLinkSnippet(cleanText, editorMode, DEFAULT_LINK_TEXT, small);
    markActionInsert();
    setPopoverOpen(false);
    onInsert(snippet, capturedRange);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      {anchorOnly ? (
        <PopoverAnchor asChild>
          <span className="inline-block w-0 h-6 pointer-events-none" aria-hidden="true" />
        </PopoverAnchor>
      ) : (
        <ScalePodsTooltip content="Insert unsubscribe link">
          <PopoverTrigger asChild>
            <button
              ref={triggerRef}
              type="button"
              data-toolbar-item="true"
              tabIndex={triggerTabIndex}
              onKeyDown={onTriggerKeyDown}
              disabled={disabled}
              aria-label="Insert unsubscribe link"
              className="inline-flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-transparent hover:bg-tint/[0.06] text-xs font-medium text-fg-2 hover:text-fg transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand"
            >
              <Unlink className="w-3.5 h-3.5 text-warning shrink-0" />
              {!compact && <span className="hidden xl:inline">Unsubscribe</span>}
            </button>
          </PopoverTrigger>
        </ScalePodsTooltip>
      )}

      <PopoverContent
        align="end"
        sideOffset={6}
        {...popoverFocusProps}
        className="w-80 p-3.5 bg-surface text-fg border border-line shadow-2xl"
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
              className="block text-xs font-medium text-fg"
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
              className="w-full h-9 px-2.5 rounded-lg bg-canvas border border-line text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
            />
            <p className="text-[11px] text-fg-3">
              Resolves to a unique per-recipient opt-out URL at send time.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-fg-2 cursor-pointer select-none">
            <input type="checkbox" checked={small} onChange={(e) => setSmall(e.target.checked)} className="accent-[var(--brand,#2563eb)]" />
            Small grey text, so it sits quietly under your email
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleCloseAndRestoreFocus}
              className="h-8 px-3 rounded-lg bg-surface-2 hover:bg-tint/[0.08] border border-line text-xs text-fg-2 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white transition-colors"
            >
              Insert
            </button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
