'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Image as ImageIcon } from 'lucide-react';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/email/ui/Popover';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { formatImageSnippet, sanitizeUrl } from '@/lib/email/body-composer';
import { usePopoverFocusRestore } from './editor-utils';

export interface ImagePopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editorMode: 'visual' | 'html';
  initialAlt?: string;
  triggerTabIndex?: number;
  onTriggerKeyDown?: React.KeyboardEventHandler<HTMLButtonElement>;
  compact?: boolean;
  anchorOnly?: boolean;
  onInsert: (snippet: string) => void;
  onCancelFocusRestore: () => void;
}

export function ImagePopover({
  open,
  onOpenChange,
  editorMode,
  initialAlt = '',
  triggerTabIndex,
  onTriggerKeyDown,
  compact = false,
  anchorOnly = false,
  onInsert,
  onCancelFocusRestore,
}: ImagePopoverProps) {
  const [url, setUrl] = useState('');
  const [altText, setAltText] = useState('');
  const [widthInput, setWidthInput] = useState('');
  const [touched, setTouched] = useState(false);
  const urlRef = useRef<HTMLInputElement | null>(null);
  const { closeAndRestoreField, markActionInsert, popoverFocusProps } = usePopoverFocusRestore(
    open,
    onOpenChange,
    onCancelFocusRestore
  );

  useEffect(() => {
    if (!open) return;
    setUrl('');
    setAltText(initialAlt.replace(/[\r\n]+/g, ' ').trim());
    setWidthInput('');
    setTouched(false);
    const raf = requestAnimationFrame(() => {
      urlRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, initialAlt]);

  const sanitizedSrc = useMemo(
    () => sanitizeUrl(url, { allowTemplateVars: false }),
    [url]
  );

  const parsedWidth = useMemo(() => {
    const trimmed = widthInput.trim();
    if (!trimmed) return { valid: true, value: null as number | null };
    const n = Number(trimmed);
    if (!Number.isInteger(n) || n < 16 || n > 2000) {
      return { valid: false, value: null };
    }
    return { valid: true, value: n };
  }, [widthInput]);

  const altValid = altText.trim().length > 0;
  const canInsert = Boolean(sanitizedSrc && altValid && parsedWidth.valid);

  const urlInvalid = (touched || url.trim().length > 0) && !sanitizedSrc;
  const altInvalid = touched && !altValid;

  const handleClose = () => {
    closeAndRestoreField();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!canInsert || !sanitizedSrc) return;
    const snippet = formatImageSnippet(
      altText.trim(),
      sanitizedSrc,
      editorMode,
      parsedWidth.value
    );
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
        <ScalePodsTooltip content="Insert hosted image">
          <PopoverTrigger asChild>
            <button
              type="button"
              data-toolbar-item="true"
              tabIndex={triggerTabIndex}
              onKeyDown={onTriggerKeyDown}
              aria-label="Insert hosted image"
              className="inline-flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-transparent hover:bg-tint/[0.06] text-xs font-medium text-fg-2 hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand"
            >
              <ImageIcon className="w-3.5 h-3.5 text-brand shrink-0" />
              {!compact && <span className="hidden xl:inline">Image</span>}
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
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-warning/10 border border-warning/30 text-[11px] text-warning leading-relaxed">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>Images can reduce deliverability in cold emails. Hosted https:// URLs only.</span>
          </div>

          <div className="space-y-1">
            <label htmlFor="editor-img-url" className="block text-xs font-medium text-fg">
              Image URL
            </label>
            <input
              id="editor-img-url"
              ref={urlRef}
              type="text"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (!touched) setTouched(true);
              }}
              placeholder="https://cdn.yourdomain.com/banner.png"
              className={`w-full h-9 px-2.5 rounded-lg bg-canvas border text-xs text-fg placeholder:text-fg-3 focus:outline-none ${
                urlInvalid
                  ? 'border-rose-500 focus:border-rose-400'
                  : 'border-line focus:border-brand'
              }`}
            />
            {urlInvalid && (
              <p className="text-[11px] text-danger" role="alert">
                Enter a valid https:// or http:// image URL.
              </p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 space-y-1">
              <label htmlFor="editor-img-alt" className="block text-xs font-medium text-fg">
                Alt text <span className="text-danger">*</span>
              </label>
              <input
                id="editor-img-alt"
                type="text"
                value={altText}
                onChange={(e) => setAltText(e.target.value)}
                placeholder="Product screenshot"
                className={`w-full h-9 px-2.5 rounded-lg bg-canvas border text-xs text-fg placeholder:text-fg-3 focus:outline-none ${
                  altInvalid
                    ? 'border-rose-500 focus:border-rose-400'
                    : 'border-line focus:border-brand'
                }`}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="editor-img-width" className="block text-xs font-medium text-fg">
                Width px
              </label>
              <input
                id="editor-img-width"
                type="number"
                min={16}
                max={2000}
                value={widthInput}
                onChange={(e) => setWidthInput(e.target.value)}
                placeholder="Auto"
                className={`w-full h-9 px-2.5 rounded-lg bg-canvas border text-xs text-fg placeholder:text-fg-3 tabular-nums focus:outline-none ${
                  !parsedWidth.valid
                    ? 'border-rose-500 focus:border-rose-400'
                    : 'border-line focus:border-brand'
                }`}
              />
            </div>
          </div>

          {altInvalid && (
            <p className="text-[11px] text-danger" role="alert">
              Alt text is required for accessibility and plain-text email fallback.
            </p>
          )}
          {!parsedWidth.valid && (
            <p className="text-[11px] text-danger" role="alert">
              Width must be a whole number between 16 and 2000 px.
            </p>
          )}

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
              disabled={!canInsert}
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
