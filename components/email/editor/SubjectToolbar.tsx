'use client';

import React, { useRef } from 'react';
import { VariablesPopover } from './VariablesPopover';
import { SpintaxEmojiPopover } from './SpintaxEmojiPopover';
import { handleToolbarRovingKeyDown } from './editor-utils';

export type SubjectPopoverKind = 'variables' | 'spintax' | null;

export interface SubjectToolbarProps {
  activePopover: SubjectPopoverKind;
  onPopoverChange: (kind: SubjectPopoverKind) => void;
  customVariableKeys?: string[];
  capturedSelectionText: string;
  onInsertToken: (snippet: string, variableKey?: string) => void;
  onRestoreFocus: () => void;
}

export function SubjectToolbar({
  activePopover,
  onPopoverChange,
  customVariableKeys = [],
  capturedSelectionText,
  onInsertToken,
  onRestoreFocus,
}: SubjectToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Subject line personalization toolbar"
      onKeyDown={(e) => handleToolbarRovingKeyDown(e, toolbarRef.current)}
      className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-surface-2 px-1 py-0.5"
    >
      <VariablesPopover
        open={activePopover === 'variables'}
        onOpenChange={(next) => onPopoverChange(next ? 'variables' : null)}
        customVariableKeys={customVariableKeys}
        includeSpecial={false}
        triggerTabIndex={0}
        tooltipText="Insert variable in subject"
        onInsert={(token, key) => onInsertToken(token, key)}
        onCancelFocusRestore={onRestoreFocus}
      />
      <span className="h-3.5 w-px bg-tint/[0.14] mx-0.5 shrink-0" aria-hidden="true" />
      <SpintaxEmojiPopover
        open={activePopover === 'spintax'}
        onOpenChange={(next) => onPopoverChange(next ? 'spintax' : null)}
        isSubjectMode={true}
        initialFirstOption={capturedSelectionText}
        triggerTabIndex={-1}
        onInsert={(snippet) => onInsertToken(snippet)}
        onCancelFocusRestore={onRestoreFocus}
      />
    </div>
  );
}
