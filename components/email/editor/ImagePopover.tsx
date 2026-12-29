'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Image as ImageIcon, Loader2, Upload } from 'lucide-react';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/email/ui/Popover';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { formatImageSnippet, sanitizeUrl } from '@/lib/email/body-composer';
import { usePopoverFocusRestore } from './editor-utils';
import { PreviewPicture } from './PreviewPicture';
import { compressImageForUpload } from '@/lib/email/compress-image';
import { EMAIL_IMAGE_MAX_BYTES, EMAIL_IMAGE_MAX_WIDTH } from '@/lib/email/email-image-upload';

/** Email body width; larger images are shown at this width so they don't overflow on phones. */
const EMAIL_DISPLAY_WIDTH = 600;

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
  // an uploaded picture is shown as itself; only a pasted web address is shown as text
  const [uploaded, setUploaded] = useState('');
  const [altText, setAltText] = useState('');
  const [widthInput, setWidthInput] = useState('');
  const [touched, setTouched] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const urlRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const { closeAndRestoreField, markActionInsert, popoverFocusProps } = usePopoverFocusRestore(
    open,
    onOpenChange,
    onCancelFocusRestore
  );

  useEffect(() => {
    if (!open) return;
    setUrl('');
    setUploaded('');
    setAltText(initialAlt.replace(/[\r\n]+/g, ' ').trim());
    setWidthInput('');
    setTouched(false);
    setUploading(false);
    setUploadError(null);
    setUploadNote(null);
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

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    setUploadError(null);
    setUploadNote(null);
    if (!picked.type.startsWith('image/') || picked.type === 'image/svg+xml') {
      setUploadError('Choose a PNG, JPG or GIF image.');
      return;
    }
    if (picked.size > 20 * 1024 * 1024) {
      setUploadError('That file is over 20 MB. Choose a smaller image.');
      return;
    }
    setUploading(true);
    try {
      const compressed = await compressImageForUpload(picked, { maxWidth: EMAIL_IMAGE_MAX_WIDTH, quality: 0.82 });
      if (compressed.file.size > EMAIL_IMAGE_MAX_BYTES) {
        throw new Error(
          picked.type === 'image/gif'
            ? 'GIFs must be 2 MB or smaller. Try a shorter or smaller GIF.'
            : 'This image is still over 2 MB after compression. Try a smaller image.'
        );
      }
      const fd = new FormData();
      fd.append('file', compressed.file);
      const res = await fetch('/api/email/images', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data.url) {
        throw new Error(data?.error || 'Upload failed. Please try again.');
      }
      setUrl(data.url);
      setUploaded(data.url);
      setTouched(true);
      if (!altText.trim()) {
        const guess = picked.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
        if (guess) setAltText(guess.slice(0, 80));
      }
      if (!widthInput.trim() && compressed.width > EMAIL_DISPLAY_WIDTH) {
        setWidthInput(String(EMAIL_DISPLAY_WIDTH));
      }
      const kb = Math.max(1, Math.round((data.bytes || compressed.file.size) / 1024));
      setUploadNote(`Uploaded (${kb} KB). Check the description, then insert.`);
    } catch (err: any) {
      setUploadError(err?.message || 'Upload failed. Please try again.');
    } finally {
      setUploading(false);
    }
  };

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
        <ScalePodsTooltip content="Insert image">
          <PopoverTrigger asChild>
            <button
              type="button"
              data-toolbar-item="true"
              tabIndex={triggerTabIndex}
              onKeyDown={onTriggerKeyDown}
              aria-label="Insert image"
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
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-warning/10 border border-transparent text-[11px] text-warning leading-relaxed">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>Images can lower inbox placement in cold emails. Keep it to one small image with real text around it.</span>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="editor-img-url" className="block text-xs font-medium text-fg">
                {uploaded && url === uploaded ? 'Your picture' : 'Web address of a picture'}
              </label>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-md bg-surface-2 border border-line hover:border-brand/50 text-[11px] font-medium text-fg-2 hover:text-fg transition-colors disabled:opacity-60"
              >
                {uploading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3 text-brand" />}
                {uploading ? 'Uploading…' : uploaded ? 'Upload another' : 'Upload picture'}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="hidden"
                onChange={handleFileChosen}
              />
            </div>
            {uploaded && url === uploaded ? (
              <div className="flex items-center gap-2">
                <PreviewPicture url={uploaded} label={altText || 'Uploaded picture'} className="max-h-20 max-w-[180px] rounded-md border border-line" />
                <button
                  type="button"
                  onClick={() => {
                    setUrl('');
                    setUploaded('');
                    setUploadNote(null);
                  }}
                  className="text-[11px] text-fg-3 hover:text-fg"
                >
                  Remove
                </button>
              </div>
            ) : (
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
            )}
            {urlInvalid && (
              <p className="text-[11px] text-danger" role="alert">
                Enter a valid https:// or http:// image URL.
              </p>
            )}
            {uploadError && (
              <p className="text-[11px] text-danger" role="alert">
                {uploadError}
              </p>
            )}
            {uploadNote && !uploadError && <p className="text-[11px] text-success">{uploadNote}</p>}
            <p className="text-[11px] text-fg-3">
              Upload a PNG, JPG or GIF, or paste a picture&apos;s web address. Uploads are resized to {EMAIL_IMAGE_MAX_WIDTH}px wide at most.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 space-y-1">
              <label htmlFor="editor-img-alt" className="block text-xs font-medium text-fg">
                Description <span className="text-danger">*</span>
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
              Add a short description. People see it if the picture does not load.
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
