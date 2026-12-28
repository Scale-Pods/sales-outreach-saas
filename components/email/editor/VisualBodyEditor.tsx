'use client';

/**
 * The Visual side of the email editor: links read as their words, pictures show as pictures, and
 * no tags or web storage addresses are on screen. It reads and writes the same editable text the
 * toolbar already works with, so inserting a link, picture or variable is unchanged for callers.
 */
import React, { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Link2, Trash2, Unlink } from 'lucide-react';
import {
  changePicture,
  cleanEditorLinkUrl,
  pictureInfo,
  pointAt,
  readAttr,
  renderVisual,
  serializeVisual,
  spliceSnippet,
  writeAttr,
  UNSUBSCRIBE_HREF_RE,
} from '@/lib/email/visual-editor';

export interface VisualEditorHandle {
  /** The editable text, so code written for a textarea can read it. */
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  /** The selected words as they look on screen. */
  readonly selectedText: string;
  focus(): void;
  setSelectionRange(start: number, end: number): void;
  insert(snippet: string, range?: { start: number; end: number } | null): void;
  /** Takes a whole new text, with what to leave selected, as one undo step. */
  replaceText(text: string, start: number, end: number): void;
}

interface Props {
  value: string;
  onChange: (text: string) => void;
  id?: string;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  minHeight?: number;
}

type Picked = { kind: 'link'; el: HTMLElement } | { kind: 'picture'; el: HTMLElement } | null;

const PICTURE_WIDTHS = [
  { label: 'Small', width: 300 },
  { label: 'Medium', width: 450 },
  { label: 'Full', width: 600 },
];

const currentUrl = (el: HTMLElement) => el.dataset.veUrl ?? readAttr(el.dataset.veOpen || '', 'href') ?? '';

export const VisualBodyEditor = forwardRef<VisualEditorHandle, Props>(function VisualBodyEditor(
  { value, onChange, id, ariaLabel = 'Email body', placeholder, className = '', minHeight = 300 },
  ref
) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const emitted = useRef<string | null>(null);
  const selection = useRef({ start: 0, end: 0, words: '' });
  const history = useRef<{ past: { text: string; caret: number }[]; future: { text: string; caret: number }[]; at: number }>({ past: [], future: [], at: 0 });
  const [picked, setPicked] = useState<Picked>(null);
  const [linkDraft, setLinkDraft] = useState('');
  const [empty, setEmpty] = useState(!value);

  const rememberSelection = useCallback(() => {
    const root = rootRef.current;
    const sel = root?.ownerDocument.getSelection();
    if (!root || !sel || !sel.anchorNode || !sel.focusNode || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return;
    const { offsets, links } = serializeVisual(root, [
      { node: sel.anchorNode, offset: sel.anchorOffset },
      { node: sel.focusNode, offset: sel.focusOffset },
    ]);
    const [a, b] = offsets;
    if (a === null || b === null) return;
    selection.current = { start: Math.min(a, b), end: Math.max(a, b), words: sel.toString() };
    const link = links.find((l) => Math.min(a, b) >= l.start && Math.max(a, b) <= l.end && Math.max(a, b) > l.start && Math.min(a, b) < l.end);
    if (link) {
      setPicked((now) => (now?.el === link.el ? now : { kind: 'link', el: link.el }));
      setLinkDraft(currentUrl(link.el));
    } else {
      setPicked((now) => (now?.kind === 'link' ? null : now));
    }
  }, []);

  const placeCaret = useCallback((start: number, end = start) => {
    const root = rootRef.current;
    if (!root) return;
    const from = pointAt(root, start);
    const to = end === start ? from : pointAt(root, end);
    const sel = root.ownerDocument.getSelection();
    sel?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
    selection.current = { start, end, words: sel?.toString() || '' };
  }, []);

  const record = useCallback((before: string) => {
    const h = history.current;
    const now = Date.now();
    // a burst of typing is one undo step
    if (now - h.at > 600 || h.past.length === 0) {
      h.past.push({ text: before, caret: selection.current.start });
      if (h.past.length > 100) h.past.shift();
    }
    h.at = now;
    h.future = [];
  }, []);

  const emit = useCallback(
    (text: string) => {
      if (text === emitted.current) return;
      record(emitted.current ?? '');
      emitted.current = text;
      setEmpty(!text);
      onChange(text);
    },
    [onChange, record]
  );

  /** Reads the page back after the browser or a control changed it. */
  const sync = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    emit(serializeVisual(root).text);
    if (!root.lastElementChild?.hasAttribute('data-ve-filler')) {
      const filler = root.ownerDocument.createElement('br');
      filler.dataset.veFiller = '1';
      root.appendChild(filler);
    }
  }, [emit]);

  const show = useCallback(
    (text: string, caret: number | null) => {
      const root = rootRef.current;
      if (!root) return;
      renderVisual(root, text);
      setPicked(null);
      setEmpty(!text);
      if (caret !== null) {
        root.focus();
        placeCaret(caret);
      }
    },
    [placeCaret]
  );

  // Draw again only when the text came from outside (another step or version, or a toolbar).
  useLayoutEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    history.current = { past: [], future: [], at: 0 };
    selection.current = { start: value.length, end: value.length, words: '' };
    show(value, null);
  }, [value, show]);

  const insert = useCallback(
    (snippet: string, range?: { start: number; end: number } | null) => {
      const root = rootRef.current;
      if (!root) return;
      const { text, links } = serializeVisual(root);
      const at = range ?? selection.current;
      const next = spliceSnippet(text, links, snippet, at.start, at.end);
      history.current.at = 0;
      show(next.text, next.caret);
      emit(next.text);
    },
    [emit, show]
  );

  const replaceText = useCallback(
    (text: string, start: number, end: number) => {
      history.current.at = 0;
      show(text, null);
      rootRef.current?.focus();
      placeCaret(start, end);
      emit(text);
    },
    [emit, placeCaret, show]
  );

  useImperativeHandle(
    ref,
    () => ({
      get value() {
        return rootRef.current ? serializeVisual(rootRef.current).text : '';
      },
      get selectionStart() {
        return selection.current.start;
      },
      get selectionEnd() {
        return selection.current.end;
      },
      get selectedText() {
        return selection.current.words;
      },
      focus: () => {
        rootRef.current?.focus();
        placeCaret(selection.current.start, selection.current.end);
      },
      setSelectionRange: placeCaret,
      insert,
      replaceText,
    }),
    [insert, placeCaret, replaceText]
  );

  const travel = (back: boolean) => {
    const h = history.current;
    const step = (back ? h.past : h.future).pop();
    if (!step) return;
    (back ? h.future : h.past).push({ text: emitted.current ?? '', caret: selection.current.start });
    h.at = 0;
    emitted.current = step.text;
    show(step.text, Math.min(step.caret, step.text.length));
    onChange(step.text);
  };

  /** Typing at the edge of a link goes outside it, so links don't swallow the next words. */
  const stepOutOfLink = (): boolean => {
    const root = rootRef.current;
    const sel = root?.ownerDocument.getSelection();
    if (!root || !sel || !sel.isCollapsed || !sel.anchorNode || !root.contains(sel.anchorNode)) return false;
    const node = sel.anchorNode;
    const from = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
    const link = from?.closest<HTMLElement>('.ve-link');
    if (!link || !root.contains(link)) return false;
    const range = root.ownerDocument.createRange();
    range.selectNodeContents(link);
    range.setEnd(node, sel.anchorOffset);
    const before = range.toString().length;
    const atStart = before === 0;
    if (!atStart && before !== (link.textContent || '').length) return false;
    const next = root.ownerDocument.createRange();
    if (atStart) next.setStartBefore(link);
    else next.setStartAfter(link);
    next.collapse(true);
    sel.removeAllRanges();
    sel.addRange(next);
    return true;
  };

  const typeText = (text: string) => {
    const root = rootRef.current;
    const sel = root?.ownerDocument.getSelection();
    if (!root || !sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const node = root.ownerDocument.createTextNode(text);
    range.insertNode(node);
    sel.collapse(node, text.length);
  };

  const handleBeforeInput = (e: InputEvent) => {
    const type = e.inputType;
    if (type === 'historyUndo' || type === 'historyRedo') {
      e.preventDefault();
      travel(type === 'historyUndo');
      return;
    }
    if (type === 'insertParagraph' || type === 'insertLineBreak') {
      e.preventDefault();
      rememberSelection();
      insert('\n');
      return;
    }
    if (type === 'insertText' && e.data && stepOutOfLink()) {
      e.preventDefault();
      typeText(e.data);
      sync();
      rememberSelection();
      return;
    }
    // no bold/colour commands from the browser: the body keeps to what the toolbar offers
    if (type.startsWith('format')) e.preventDefault();
  };

  const latestBeforeInput = useRef(handleBeforeInput);
  latestBeforeInput.current = handleBeforeInput;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const before = (e: Event) => latestBeforeInput.current(e as InputEvent);
    const changed = () => rememberSelection();
    root.addEventListener('beforeinput', before);
    root.ownerDocument.addEventListener('selectionchange', changed);
    return () => {
      root.removeEventListener('beforeinput', before);
      root.ownerDocument.removeEventListener('selectionchange', changed);
    };
  }, [rememberSelection]);

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (!text) return;
    rememberSelection();
    insert(text);
  };

  const handleClick = (e: React.MouseEvent) => {
    const picture = (e.target as HTMLElement).closest<HTMLElement>('.ve-img');
    if (picture) setPicked({ kind: 'picture', el: picture });
    else setPicked((now) => (now?.kind === 'picture' ? null : now));
  };

  /** Applies a change made in the bar under the editor, then keeps the same thing selected. */
  const applyToPicked = (change: (el: HTMLElement) => void) => {
    const root = rootRef.current;
    if (!root || !picked || !root.contains(picked.el)) return;
    change(picked.el);
    history.current.at = 0;
    sync();
  };

  const setPicture = (patch: { alt?: string; width?: number | null }) => {
    applyToPicked((el) => {
      const raw = changePicture(el.dataset.veRaw || '', patch);
      el.dataset.veRaw = raw;
      if (patch.width !== undefined) {
        if (patch.width === null) el.removeAttribute('width');
        else el.setAttribute('width', String(patch.width));
      }
      if (patch.alt !== undefined && el.tagName === 'IMG') el.setAttribute('alt', patch.alt);
      setPicked({ kind: 'picture', el });
    });
  };

  const setLink = (typed: string) => {
    setLinkDraft(typed);
    const url = cleanEditorLinkUrl(typed);
    if (!url || /\s/.test(url)) return;
    applyToPicked((el) => {
      if (el.dataset.veUrl !== undefined) {
        el.dataset.veUrl = url;
        el.dataset.veMd = '';
      } else {
        el.dataset.veOpen = writeAttr(el.dataset.veOpen || '<a>', 'href', url);
      }
    });
  };

  const removeLink = () => {
    applyToPicked((el) => {
      el.replaceWith(...Array.from(el.childNodes));
    });
    setPicked(null);
  };

  const removePicture = () => {
    applyToPicked((el) => el.remove());
    setPicked(null);
  };

  const info = picked?.kind === 'picture' ? pictureInfo(picked.el) : null;
  const unsubscribeLink = picked?.kind === 'link' && UNSUBSCRIBE_HREF_RE.test(currentUrl(picked.el));
  const linkValid = !linkDraft || Boolean(cleanEditorLinkUrl(linkDraft));

  return (
    <div>
      <div className="relative">
        {empty && placeholder && (
          <p className="pointer-events-none absolute inset-x-0 top-0 p-3.5 text-sm leading-relaxed text-fg-3">{placeholder}</p>
        )}
        <div
          id={id}
          ref={rootRef}
          role="textbox"
          aria-multiline="true"
          aria-label={ariaLabel}
          contentEditable
          suppressContentEditableWarning
          spellCheck
          onInput={() => {
            sync();
            rememberSelection();
          }}
          onPaste={handlePaste}
          onDrop={(e) => e.preventDefault()}
          onClick={handleClick}
          onKeyDown={(e) => {
            if (!(e.ctrlKey || e.metaKey)) return;
            const key = e.key.toLowerCase();
            if (key === 'z' || key === 'y') {
              e.preventDefault();
              travel(key === 'z' && !e.shiftKey);
            }
          }}
          style={{ minHeight }}
          className={`ve-root w-full max-h-[520px] overflow-auto whitespace-pre-wrap break-words bg-canvas border border-line p-3.5 text-sm text-fg leading-relaxed focus:outline-none focus:border-brand [&_.ve-link]:text-brand [&_.ve-link]:underline [&_.ve-link]:underline-offset-2 [&_img.ve-img]:inline-block [&_img.ve-img]:max-w-full [&_img.ve-img]:h-auto [&_img.ve-img]:rounded-md [&_img.ve-img]:align-bottom [&_img.ve-img]:cursor-pointer [&_.ve-img-missing]:inline-block [&_.ve-img-missing]:rounded-md [&_.ve-img-missing]:border [&_.ve-img-missing]:border-line [&_.ve-img-missing]:bg-surface-2 [&_.ve-img-missing]:px-2.5 [&_.ve-img-missing]:py-1 [&_.ve-img-missing]:text-xs [&_.ve-img-missing]:cursor-pointer [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 ${className}`}
        />
      </div>

      {picked?.kind === 'link' && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-2">
          <Link2 className="w-3.5 h-3.5 shrink-0 text-brand" aria-hidden="true" />
          {unsubscribeLink ? (
            <span className="flex-1 min-w-0 text-xs text-fg-2">Unsubscribe link. Each person gets their own.</span>
          ) : (
            <label className="flex flex-1 min-w-[220px] items-center gap-2 text-xs text-fg-3">
              <span className="shrink-0">Goes to</span>
              <input
                type="text"
                value={linkDraft}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://yourwebsite.com"
                className={`h-7 w-full min-w-0 rounded-md bg-canvas border px-2 text-xs text-fg focus:outline-none ${linkValid ? 'border-line focus:border-brand' : 'border-rose-500'}`}
              />
            </label>
          )}
          <button type="button" onClick={removeLink} className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs text-fg-2 hover:text-fg hover:bg-tint/[0.06]">
            <Unlink className="w-3.5 h-3.5" /> Remove link
          </button>
        </div>
      )}

      {picked?.kind === 'picture' && info && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-2">
          <ImageIcon className="w-3.5 h-3.5 shrink-0 text-brand" aria-hidden="true" />
          <label className="flex flex-1 min-w-[200px] items-center gap-2 text-xs text-fg-3">
            <span className="shrink-0">Description</span>
            <input
              type="text"
              value={info.alt}
              maxLength={120}
              onChange={(e) => setPicture({ alt: e.target.value })}
              className="h-7 w-full min-w-0 rounded-md bg-canvas border border-line px-2 text-xs text-fg focus:outline-none focus:border-brand"
            />
          </label>
          <div role="group" aria-label="Picture width" className="inline-flex items-center rounded-md border border-line bg-canvas p-0.5">
            {PICTURE_WIDTHS.map((size) => (
              <button
                key={size.width}
                type="button"
                aria-pressed={info.width === size.width}
                onClick={() => setPicture({ width: size.width })}
                className={`px-2 py-0.5 rounded text-[11px] font-medium ${info.width === size.width ? 'bg-brand-solid text-white' : 'text-fg-3 hover:text-fg'}`}
              >
                {size.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={removePicture} className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs text-fg-2 hover:text-danger hover:bg-tint/[0.06]">
            <Trash2 className="w-3.5 h-3.5" /> Remove
          </button>
        </div>
      )}
    </div>
  );
});
