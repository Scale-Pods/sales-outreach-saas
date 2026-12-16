'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  Image as ImageIcon,
  Link2,
  MoreHorizontal,
  Smile,
  Unlink,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/email/ui/Popover';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { UnsubscribeLinkPopover } from '@/components/email/UnsubscribeLinkPopover';
import { VariablesPopover } from './VariablesPopover';
import { LinkPopover } from './LinkPopover';
import { ImagePopover } from './ImagePopover';
import { SpintaxEmojiPopover } from './SpintaxEmojiPopover';
import { handleToolbarRovingKeyDown, TextSelectionRange } from './editor-utils';

export type BodyPopoverKind =
  | 'variables'
  | 'unsubscribe'
  | 'link'
  | 'image'
  | 'spintax'
  | 'more'
  | null;

export interface StepEditorToolbarProps {
  editorMode: 'visual' | 'html';
  onModeChange: (mode: 'visual' | 'html') => void;
  editorRef: React.RefObject<HTMLTextAreaElement | null>;
  activePopover: BodyPopoverKind;
  onPopoverChange: (kind: BodyPopoverKind) => void;
  capturedSelectionRange: TextSelectionRange | null;
  capturedSelectionText: string;
  customVariableKeys?: string[];
  onInsertSnippet: (snippet: string, selectionRange?: TextSelectionRange | null) => void;
  onOpenPreviewModal: () => void;
  onRestoreFocus: () => void;
}

export function StepEditorToolbar({
  editorMode,
  onModeChange,
  editorRef,
  activePopover,
  onPopoverChange,
  capturedSelectionRange,
  capturedSelectionText,
  customVariableKeys = [],
  onInsertSnippet,
  onOpenPreviewModal,
  onRestoreFocus,
}: StepEditorToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const switchingFromMoreRef = useRef(false);
  const [widthTier, setWidthTier] = useState<'full' | 'medium' | 'narrow'>('full');

  useEffect(() => {
    const el = toolbarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const updateTier = (width: number) => {
      if (width < 340) setWidthTier('narrow');
      else if (width < 410) setWidthTier('medium');
      else setWidthTier('full');
    };

    updateTier(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateTier(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const linkOverflowed = widthTier === 'narrow';
  const imageOverflowed = widthTier !== 'full';
  const unsubOverflowed = widthTier !== 'full';
  const spintaxOverflowed = widthTier !== 'full';
  const hasOverflow = widthTier !== 'full';

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Email body formatting and personalization toolbar"
      onKeyDown={(e) => handleToolbarRovingKeyDown(e, toolbarRef.current)}
      className="sticky top-0 z-20 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-t-lg border border-b-0 border-line bg-surface-2/95 backdrop-blur-sm"
    >
      {/* Left: Visual | HTML segmented toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div
          role="group"
          aria-label="Body editor mode"
          className="inline-flex items-center rounded-md bg-canvas border border-line p-0.5"
        >
          <button
            type="button"
            data-toolbar-item="true"
            tabIndex={0}
            aria-pressed={editorMode === 'visual'}
            onClick={() => onModeChange('visual')}
            className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand ${
              editorMode === 'visual' ? 'bg-brand-solid text-white' : 'text-fg-3 hover:text-fg'
            }`}
          >
            Visual
          </button>
          <button
            type="button"
            data-toolbar-item="true"
            tabIndex={-1}
            aria-pressed={editorMode === 'html'}
            onClick={() => onModeChange('html')}
            className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand ${
              editorMode === 'html' ? 'bg-brand-solid text-white' : 'text-fg-3 hover:text-fg'
            }`}
          >
            HTML
          </button>
        </div>
      </div>

      {/* Right: Insert tools + overflow + Preview */}
      <div className="flex items-center gap-0.5 min-w-0">
        <span className="h-4 w-px bg-tint/[0.14] mx-1 shrink-0" aria-hidden="true" />

        <VariablesPopover
          open={activePopover === 'variables'}
          onOpenChange={(next) => onPopoverChange(next ? 'variables' : null)}
          customVariableKeys={customVariableKeys}
          includeSpecial={true}
          triggerTabIndex={-1}
          compact={true}
          onInsert={(token) => onInsertSnippet(token)}
          onCancelFocusRestore={onRestoreFocus}
        />

        {!linkOverflowed ? (
          <LinkPopover
            open={activePopover === 'link'}
            onOpenChange={(next) => onPopoverChange(next ? 'link' : null)}
            editorMode={editorMode}
            initialLabel={capturedSelectionText}
            triggerTabIndex={-1}
            compact={true}
            onInsert={(snippet) => onInsertSnippet(snippet)}
            onCancelFocusRestore={onRestoreFocus}
          />
        ) : activePopover === 'link' ? (
          <LinkPopover
            open={true}
            onOpenChange={(next) => onPopoverChange(next ? 'link' : null)}
            editorMode={editorMode}
            initialLabel={capturedSelectionText}
            anchorOnly={true}
            onInsert={(snippet) => onInsertSnippet(snippet)}
            onCancelFocusRestore={onRestoreFocus}
          />
        ) : null}

        {!imageOverflowed ? (
          <ImagePopover
            open={activePopover === 'image'}
            onOpenChange={(next) => onPopoverChange(next ? 'image' : null)}
            editorMode={editorMode}
            initialAlt={capturedSelectionText}
            triggerTabIndex={-1}
            compact={true}
            onInsert={(snippet) => onInsertSnippet(snippet)}
            onCancelFocusRestore={onRestoreFocus}
          />
        ) : activePopover === 'image' ? (
          <ImagePopover
            open={true}
            onOpenChange={(next) => onPopoverChange(next ? 'image' : null)}
            editorMode={editorMode}
            initialAlt={capturedSelectionText}
            anchorOnly={true}
            onInsert={(snippet) => onInsertSnippet(snippet)}
            onCancelFocusRestore={onRestoreFocus}
          />
        ) : null}

        {!unsubOverflowed ? (
          <UnsubscribeLinkPopover
            editorMode={editorMode}
            editorRef={editorRef}
            open={activePopover === 'unsubscribe'}
            onOpenChange={(next) => onPopoverChange(next ? 'unsubscribe' : null)}
            externalSelectionRange={capturedSelectionRange}
            triggerTabIndex={-1}
            compact={true}
            onInsert={(snippet, range) => onInsertSnippet(snippet, range)}
          />
        ) : activePopover === 'unsubscribe' ? (
          <UnsubscribeLinkPopover
            editorMode={editorMode}
            editorRef={editorRef}
            open={true}
            onOpenChange={(next) => onPopoverChange(next ? 'unsubscribe' : null)}
            externalSelectionRange={capturedSelectionRange}
            anchorOnly={true}
            onInsert={(snippet, range) => onInsertSnippet(snippet, range)}
          />
        ) : null}

        {!spintaxOverflowed ? (
          <SpintaxEmojiPopover
            open={activePopover === 'spintax'}
            onOpenChange={(next) => onPopoverChange(next ? 'spintax' : null)}
            isSubjectMode={false}
            initialFirstOption={capturedSelectionText}
            triggerTabIndex={-1}
            compact={true}
            onInsert={(snippet) => onInsertSnippet(snippet)}
            onCancelFocusRestore={onRestoreFocus}
          />
        ) : activePopover === 'spintax' ? (
          <SpintaxEmojiPopover
            open={true}
            onOpenChange={(next) => onPopoverChange(next ? 'spintax' : null)}
            isSubjectMode={false}
            initialFirstOption={capturedSelectionText}
            anchorOnly={true}
            onInsert={(snippet) => onInsertSnippet(snippet)}
            onCancelFocusRestore={onRestoreFocus}
          />
        ) : null}

        {hasOverflow && (
          <Popover
            open={activePopover === 'more'}
            onOpenChange={(next) => onPopoverChange(next ? 'more' : null)}
          >
            <ScalePodsTooltip content="More editor actions">
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-toolbar-item="true"
                  tabIndex={-1}
                  aria-label="More editor actions"
                  className="inline-flex items-center justify-center h-7 w-7 rounded-md bg-transparent hover:bg-tint/[0.06] text-fg-2 hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand"
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                </button>
              </PopoverTrigger>
            </ScalePodsTooltip>
            <PopoverContent
              align="end"
              sideOffset={6}
              onCloseAutoFocus={(e) => {
                if (switchingFromMoreRef.current) {
                  e.preventDefault();
                  switchingFromMoreRef.current = false;
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  onPopoverChange(null);
                  onRestoreFocus();
                }
              }}
              className="w-52 p-1.5 bg-surface text-fg border border-line shadow-2xl space-y-0.5"
            >
              {linkOverflowed && (
                <button
                  type="button"
                  onClick={() => {
                    switchingFromMoreRef.current = true;
                    onPopoverChange('link');
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-fg hover:bg-tint/[0.06] transition-colors"
                >
                  <Link2 className="w-3.5 h-3.5 text-brand shrink-0" />
                  <span>Insert link</span>
                </button>
              )}
              {imageOverflowed && (
                <button
                  type="button"
                  onClick={() => {
                    switchingFromMoreRef.current = true;
                    onPopoverChange('image');
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-fg hover:bg-tint/[0.06] transition-colors"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-brand shrink-0" />
                  <span>Insert hosted image</span>
                </button>
              )}
              {unsubOverflowed && (
                <button
                  type="button"
                  onClick={() => {
                    switchingFromMoreRef.current = true;
                    onPopoverChange('unsubscribe');
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-fg hover:bg-tint/[0.06] transition-colors"
                >
                  <Unlink className="w-3.5 h-3.5 text-warning shrink-0" />
                  <span>Insert unsubscribe link</span>
                </button>
              )}
              {spintaxOverflowed && (
                <button
                  type="button"
                  onClick={() => {
                    switchingFromMoreRef.current = true;
                    onPopoverChange('spintax');
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-fg hover:bg-tint/[0.06] transition-colors"
                >
                  <Smile className="w-3.5 h-3.5 text-warning shrink-0" />
                  <span>Spintax &amp; Emoji</span>
                </button>
              )}
            </PopoverContent>
          </Popover>
        )}

        <span className="h-4 w-px bg-tint/[0.14] mx-1 shrink-0" aria-hidden="true" />

        <ScalePodsTooltip content="Preview rendered email & send test">
          <button
            type="button"
            data-toolbar-item="true"
            tabIndex={-1}
            aria-label="Preview and test email"
            onClick={onOpenPreviewModal}
            className="inline-flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-transparent hover:bg-tint/[0.06] text-xs font-medium text-brand transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand"
          >
            <Eye className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Preview</span>
          </button>
        </ScalePodsTooltip>
      </div>
    </div>
  );
}
