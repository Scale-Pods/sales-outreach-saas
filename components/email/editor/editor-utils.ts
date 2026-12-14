import React, { useEffect, useRef } from 'react';

export interface TextSelectionRange {
  start: number;
  end: number;
}

export interface VariableCatalogEntry {
  key: string;
  label: string;
  group: 'lead' | 'sender' | 'custom' | 'special';
  example: string;
  defaultFallback: string;
  description?: string;
}

export const STATIC_VARIABLE_CATALOG: VariableCatalogEntry[] = [
  { key: 'first_name', label: 'First Name', group: 'lead', example: 'Alex', defaultFallback: 'there' },
  { key: 'last_name', label: 'Last Name', group: 'lead', example: 'Rivera', defaultFallback: 'friend' },
  { key: 'company', label: 'Company', group: 'lead', example: 'Acme Corp', defaultFallback: 'your team' },
  { key: 'job_title', label: 'Job Title', group: 'lead', example: 'VP of Sales', defaultFallback: 'team lead' },
  { key: 'phone', label: 'Phone', group: 'lead', example: '+1 (555) 014-8820', defaultFallback: '' },
  { key: 'website', label: 'Website', group: 'lead', example: 'https://acme.io', defaultFallback: 'your website' },
  { key: 'email', label: 'Email Address', group: 'lead', example: 'alex@acme.io', defaultFallback: '' },
  { key: 'sender_first_name', label: 'Sender First Name', group: 'sender', example: 'Sam', defaultFallback: '' },
  { key: 'sender_name', label: 'Sender Full Name', group: 'sender', example: 'Sam Taylor', defaultFallback: '' },
  { key: 'signature', label: 'Sender Signature', group: 'sender', example: 'Best, Sam Taylor', defaultFallback: '' },
  { key: 'physical_address', label: 'Physical Address', group: 'sender', example: '548 Market St, SF', defaultFallback: '' },
  {
    key: 'unsubscribe_url',
    label: 'Unsubscribe URL',
    group: 'special',
    example: 'https://.../unsubscribe',
    defaultFallback: '',
    description: 'Signed per-recipient one-click opt-out link',
  },
];

export interface CuratedEmoji {
  emoji: string;
  name: string;
  keywords: string;
}

export const CURATED_OUTREACH_EMOJIS: CuratedEmoji[] = [
  { emoji: '👋', name: 'Wave', keywords: 'wave hi hello intro greeting' },
  { emoji: '💡', name: 'Light Bulb', keywords: 'idea tip insight smart' },
  { emoji: '🚀', name: 'Rocket', keywords: 'launch growth fast scale' },
  { emoji: '✅', name: 'Check', keywords: 'yes done check confirm' },
  { emoji: '📅', name: 'Calendar', keywords: 'meeting schedule call book' },
  { emoji: '💬', name: 'Speech Bubble', keywords: 'chat reply question note' },
  { emoji: '⚡', name: 'Lightning', keywords: 'quick fast instant speed' },
  { emoji: '🎯', name: 'Target', keywords: 'goal aim focus relevant' },
  { emoji: '📈', name: 'Chart Up', keywords: 'growth revenue metrics roi' },
  { emoji: '🤝', name: 'Handshake', keywords: 'partner deal agree collab' },
  { emoji: '📌', name: 'Pin', keywords: 'important note follow up' },
  { emoji: '✨', name: 'Spark', keywords: 'new highlight bonus' },
  { emoji: '🙌', name: 'Celebrate', keywords: 'thanks awesome congrats' },
  { emoji: '🔍', name: 'Magnifier', keywords: 'audit check review look' },
  { emoji: '⏱️', name: 'Stopwatch', keywords: 'quick 2 min seconds short' },
  { emoji: '☕', name: 'Coffee', keywords: 'chat quick coffee intro' },
];

export const RECENT_VARS_STORAGE_KEY = 'scalepods:editor:recent_variables_v1';

export function readRecentVariables(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_VARS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

export function pushRecentVariable(key: string): string[] {
  const clean = String(key || '').trim();
  if (!clean) return readRecentVariables();
  const prev = readRecentVariables().filter((k) => k !== clean);
  const next = [clean, ...prev].slice(0, 6);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECENT_VARS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota issues
    }
  }
  return next;
}

export function captureElementSelection(
  el: HTMLInputElement | HTMLTextAreaElement | null
): { range: TextSelectionRange | null; selectedText: string } {
  if (!el || typeof el.selectionStart !== 'number' || typeof el.selectionEnd !== 'number') {
    return { range: null, selectedText: '' };
  }
  const start = el.selectionStart;
  const end = el.selectionEnd;
  return {
    range: { start, end },
    selectedText: el.value.slice(start, end),
  };
}

/**
 * Formats a variable token matching the repo's real fallback syntax (`{{key | "fallback"}}`).
 */
export function formatVariableToken(key: string, fallback?: string | null): string {
  const cleanKey = String(key || '').trim();
  const cleanFb = String(fallback || '').replace(/"/g, "'").trim();
  if (cleanFb) {
    return `{{${cleanKey} | "${cleanFb}"}}`;
  }
  return `{{${cleanKey}}}`;
}

/**
 * Inserts text into an <input> or <textarea> while:
 * 1) Restoring the captured selection range before insertion
 * 2) Trying native `document.execCommand('insertText')` first to preserve Ctrl/Cmd+Z undo stack
 * 3) Falling back to `setRangeText` + explicit React state callback if execCommand fails/no-ops
 * 4) Placing the caret immediately after the inserted text
 */
export function insertTextWithUndoFallback(
  el: HTMLInputElement | HTMLTextAreaElement | null,
  currentValue: string,
  insertion: string,
  capturedRange: TextSelectionRange | null,
  onSyncValue: (nextValue: string) => void
): void {
  const baseVal = String(currentValue || '');
  if (!el) {
    const start = capturedRange ? Math.max(0, Math.min(capturedRange.start, baseVal.length)) : baseVal.length;
    const end = capturedRange ? Math.max(start, Math.min(capturedRange.end, baseVal.length)) : baseVal.length;
    onSyncValue(`${baseVal.slice(0, start)}${insertion}${baseVal.slice(end)}`);
    return;
  }

  const start = capturedRange
    ? Math.max(0, Math.min(capturedRange.start, baseVal.length))
    : typeof el.selectionStart === 'number'
    ? el.selectionStart
    : baseVal.length;
  const end = capturedRange
    ? Math.max(start, Math.min(capturedRange.end, baseVal.length))
    : typeof el.selectionEnd === 'number'
    ? el.selectionEnd
    : baseVal.length;

  const expectedNext = `${baseVal.slice(0, start)}${insertion}${baseVal.slice(end)}`;
  const nextCaret = start + insertion.length;

  el.focus();
  el.setSelectionRange(start, end);

  let usedExecCommand = false;
  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    try {
      const ok = document.execCommand('insertText', false, insertion);
      if (ok && el.value === expectedNext) {
        usedExecCommand = true;
      }
    } catch {
      usedExecCommand = false;
    }
  }

  if (!usedExecCommand) {
    el.setRangeText(insertion, start, end, 'end');
    onSyncValue(expectedNext);
  } else if (el.value !== baseVal) {
    // Ensure React state matches immediately even if synthetic input event coalesces
    onSyncValue(el.value);
  }

  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(nextCaret, nextCaret);
  });
}

/**
 * Arrow-key roving tabindex handler for `role="toolbar"` containers.
 */
export function handleToolbarRovingKeyDown(
  e: React.KeyboardEvent<HTMLElement>,
  toolbarEl: HTMLElement | null
): void {
  if (!toolbarEl) return;
  const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
  if (!keys.includes(e.key)) return;

  const items = Array.from(
    toolbarEl.querySelectorAll<HTMLButtonElement>('button[data-toolbar-item="true"]:not(:disabled)')
  );
  if (items.length === 0) return;

  const activeIdx = items.findIndex((btn) => btn === document.activeElement);
  if (activeIdx === -1) return;

  e.preventDefault();
  let nextIdx = activeIdx;
  if (e.key === 'ArrowRight') nextIdx = (activeIdx + 1) % items.length;
  else if (e.key === 'ArrowLeft') nextIdx = (activeIdx - 1 + items.length) % items.length;
  else if (e.key === 'Home') nextIdx = 0;
  else if (e.key === 'End') nextIdx = items.length - 1;

  items.forEach((btn, idx) => {
    btn.tabIndex = idx === nextIdx ? 0 : -1;
  });
  items[nextIdx].focus();
}

/**
 * Coordinates Radix Popover Escape/Cancel/Insert focus restoration back to the active editor field
 * (preventing Radix onCloseAutoFocus from snapping focus onto the trigger button when dismissed via Escape/action).
 */
export function usePopoverFocusRestore(
  open: boolean,
  onOpenChange: (open: boolean) => void,
  onRestoreFieldFocus: () => void
) {
  const restoreFieldOnCloseRef = useRef(false);

  useEffect(() => {
    if (open) {
      restoreFieldOnCloseRef.current = false;
    }
  }, [open]);

  const closeAndRestoreField = () => {
    restoreFieldOnCloseRef.current = true;
    onOpenChange(false);
  };

  const markActionInsert = () => {
    restoreFieldOnCloseRef.current = true;
  };

  const popoverFocusProps = {
    onEscapeKeyDown: (e: Event) => {
      e.preventDefault();
      closeAndRestoreField();
    },
    onCloseAutoFocus: (e: Event) => {
      if (restoreFieldOnCloseRef.current) {
        e.preventDefault();
        restoreFieldOnCloseRef.current = false;
        onRestoreFieldFocus();
      }
    },
  };

  return { closeAndRestoreField, markActionInsert, popoverFocusProps };
}
