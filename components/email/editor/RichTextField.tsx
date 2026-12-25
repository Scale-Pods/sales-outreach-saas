'use client';

/**
 * A small body field (signature, follow-up text) with the same Visual and HTML views as the
 * campaign editor, so nobody has to read tags to change their words.
 */
import React, { useRef, useState } from 'react';
import { Bold, Italic, Link2, Underline } from 'lucide-react';
import { VisualBodyEditor, VisualEditorHandle } from './VisualBodyEditor';
import { editableTextToHtml, formatLinkSnippet, htmlToEditableText } from '@/lib/email/body-composer';
import { cleanEditorLinkUrl } from '@/lib/email/visual-editor';
import { promptDialog } from '@/components/platform/dialogs';

/** A signature sits inside a line of the email, so it is saved with line breaks, not paragraphs. */
export function editableTextToSignature(text: string): string {
  return editableTextToHtml(text)
    .replace(/<\/p>\n<p>/g, '<br /><br />')
    .replace(/^<p>/, '')
    .replace(/<\/p>$/, '');
}

interface Props {
  /** The saved form (HTML or plain text). */
  value: string;
  onChange: (value: string) => void;
  /** 'signature' saves line breaks; 'body' saves paragraphs. */
  kind: 'signature' | 'body';
  /** Changes when a different record is being edited, so the field starts over. */
  recordKey: string;
  ariaLabel: string;
  placeholder?: string;
  minHeight?: number;
}

export function RichTextField({ value, onChange, kind, recordKey, ariaLabel, placeholder, minHeight = 110 }: Props) {
  const toSaved = kind === 'signature' ? editableTextToSignature : editableTextToHtml;
  const [mode, setMode] = useState<'visual' | 'html'>('visual');
  const [draft, setDraft] = useState({ key: recordKey, saved: value, text: htmlToEditableText(value) });

  const editorRef = useRef<VisualEditorHandle | null>(null);
  const htmlRef = useRef<HTMLTextAreaElement | null>(null);

  /** Wraps the selected words in bold, italic or underline, or turns them into a link. */
  const format = async (tag: 'b' | 'i' | 'u' | 'a') => {
    const visual = mode === 'visual' ? editorRef.current : null;
    const el = htmlRef.current;
    const range = visual
      ? { start: visual.selectionStart, end: visual.selectionEnd }
      : { start: el?.selectionStart ?? value.length, end: el?.selectionEnd ?? value.length };
    const words = visual ? visual.selectedText : value.slice(range.start, range.end);
    let snippet = `<${tag}>${words || 'text'}</${tag}>`;
    if (tag === 'a') {
      const typed = await promptDialog({ title: 'Add a link', initial: 'https://', confirmLabel: 'Add link' });
      const url = typed ? cleanEditorLinkUrl(typed) : null;
      const link = url ? formatLinkSnippet(words || 'Website', url, mode) : null;
      if (!link) return;
      snippet = link;
    }
    if (visual) visual.insert(snippet, range);
    else onChange(value.slice(0, range.start) + snippet + value.slice(range.end));
  };

  // the value came from outside (opened another record, saved, or reset)
  if (draft.key !== recordKey || draft.saved !== value) {
    setDraft({ key: recordKey, saved: value, text: htmlToEditableText(value) });
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
      <div role="group" aria-label={`${ariaLabel} view`} className="inline-flex items-center rounded-md bg-canvas border border-line p-0.5">
        {(['visual', 'html'] as const).map((view) => (
          <button
            key={view}
            type="button"
            aria-pressed={mode === view}
            onClick={() => setMode(view)}
            className={`px-2 py-0.5 rounded text-[11px] font-medium ${mode === view ? 'bg-brand-solid text-white' : 'text-fg-3 hover:text-fg'}`}
          >
            {view === 'visual' ? 'Visual' : 'HTML'}
          </button>
        ))}
      </div>
        <div className="flex items-center gap-0.5">
          {(
            [
              ['b', 'Bold', Bold],
              ['i', 'Italic', Italic],
              ['u', 'Underline', Underline],
              ['a', 'Add a link', Link2],
            ] as const
          ).map(([tag, label, Icon]) => (
            <button
              key={tag}
              type="button"
              title={label}
              aria-label={label}
              // keeps the words selected in the field
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void format(tag)}
              className="p-1.5 rounded text-fg-3 hover:text-fg hover:bg-surface-2"
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>
      </div>
      {mode === 'visual' ? (
        <VisualBodyEditor
          key={recordKey}
          ref={editorRef}
          value={draft.text}
          onChange={(text) => {
            const saved = toSaved(text);
            setDraft({ key: recordKey, saved, text });
            onChange(saved);
          }}
          ariaLabel={ariaLabel}
          placeholder={placeholder}
          minHeight={minHeight}
          className="rounded-lg"
        />
      ) : (
        <textarea
          ref={htmlRef}
          rows={5}
          aria-label={`${ariaLabel} HTML`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg font-mono focus:outline-none focus:border-brand"
        />
      )}
    </div>
  );
}
