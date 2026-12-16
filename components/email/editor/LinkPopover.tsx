'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/email/ui/Popover';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { formatLinkSnippet, sanitizeUrl } from '@/lib/email/body-composer';
import { usePopoverFocusRestore } from './editor-utils';

export interface LinkPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editorMode: 'visual' | 'html';
  initialLabel?: string;
  triggerTabIndex?: number;
  onTriggerKeyDown?: React.KeyboardEventHandler<HTMLButtonElement>;
  compact?: boolean;
  anchorOnly?: boolean;
  onInsert: (snippet: string) => void;
  onCancelFocusRestore: () => void;
}

export function LinkPopover({
  open,
  onOpenChange,
  editorMode,
  initialLabel = '',
  triggerTabIndex,
  onTriggerKeyDown,
  compact = false,
  anchorOnly = false,
  onInsert,
  onCancelFocusRestore,
}: LinkPopoverProps) {
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [touchedUrl, setTouchedUrl] = useState(false);
  const urlRef = useRef<HTMLInputElement | null>(null);
  const { closeAndRestoreField, markActionInsert, popoverFocusProps } = usePopoverFocusRestore(
    open,
    onOpenChange,
    onCancelFocusRestore
  );

  useEffect(() => {
    if (!open) return;
    setUrl('');
    setLabel(initialLabel.replace(/[\r\n]+/g, ' ').trim());
    setTouchedUrl(false);
    const raf = requestAnimationFrame(() => {
      urlRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, initialLabel]);

  const sanitized = useMemo(
    () => sanitizeUrl(url, { allowTemplateVars: true }),
    [url]
  );

  const showError = (touchedUrl || url.trim().length > 0) && !sanitized;

  const handleClose = () => {
    closeAndRestoreField();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouchedUrl(true);
    if (!sanitized) return;
    const snippet = formatLinkSnippet(label.trim() || sanitized, sanitized, editorMode);
    if (!snippet) return;
    markActionInsert();
    onOpenChange(false);
    onInsert(snippet);
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {anchorOnly ? (
        <PopoverAnchor asChild>
          <span className="inline-block w-0 h-6 pointer-events-none" aria-hidden="true" />
        </PopoverAnchor>
      ) : (
        <ScalePodsTooltip content="Insert link">
          <PopoverTrigger asChild>
            <button
              type="button"
              data-toolbar-item="true"
              tabIndex={triggerTabIndex}
              onKeyDown={onTriggerKeyDown}
              aria-label="Insert link"
              className="inline-flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-transparent hover:bg-tint/[0.06] text-xs font-medium text-fg-2 hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand"
            >
              <Link2 className="w-3.5 h-3.5 text-brand shrink-0" />
              {!compact && <span className="hidden xl:inline">Link</span>}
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
              e.preventDefault();
              e.stopPropagation();
              handleClose();
            }
          }}
          className="space-y-3"
        >
          <div className="space-y-1">
            <label htmlFor="editor-link-url" className="block text-xs font-medium text-fg">
              URL
            </label>
            <input
              id="editor-link-url"
              ref={urlRef}
              type="text"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (!touchedUrl) setTouchedUrl(true);
              }}
              placeholder="https://acme.io/demo or {{website}}"
              className={`w-full h-9 px-2.5 rounded-lg bg-canvas border text-xs text-fg placeholder:text-fg-3 focus:outline-none ${
                showError
                  ? 'border-rose-500 focus:border-rose-400'
                  : 'border-line focus:border-brand'
              }`}
            />
            {showError && (
              <p className="text-[11px] text-danger" role="alert">
                Enter a valid https:// or http:// URL (or a template variable like {'{{website}}'}).
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor="editor-link-label" className="block text-xs font-medium text-fg">
              Link text
            </label>
            <input
              id="editor-link-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Book a quick call"
              className="w-full h-9 px-2.5 rounded-lg bg-canvas border border-line text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
            />
          </div>

          <p className="text-[11px] text-fg-3 leading-relaxed">
            Inserted links are tracked automatically when Click Tracking is enabled.
          </p>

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
              disabled={!sanitized}
              className="h-8 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-45 text-xs font-semibold text-white transition-colors"
            >
              Insert
            </button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
