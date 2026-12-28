'use client';

/**
 * Size, grey and emphasis for the body in the Visual editor. Size and grey apply to the lines under
 * the cursor or selection, so an unsubscribe line can be smaller than the rest of the email.
 */
import React from 'react';
import { Bold, Italic, Underline } from 'lucide-react';
import { GREY, TEXT_SIZES, setLineStyle, toggleMark, type LineStyle, type Mark, type Styled } from '@/lib/email/text-style';
import type { VisualEditorHandle } from './VisualBodyEditor';

interface Props {
  editorRef: React.RefObject<VisualEditorHandle | null>;
  onMessage?: (message: string) => void;
}

const MARKS = [
  ['strong', 'Bold', Bold],
  ['em', 'Italic', Italic],
  ['u', 'Underline', Underline],
] as const;

export function TextStyleBar({ editorRef, onMessage }: Props) {
  const run = (change: (text: string, start: number, end: number) => Styled) => {
    const editor = editorRef.current;
    if (!editor) return;
    const next = change(editor.value, editor.selectionStart, editor.selectionEnd);
    if (next.skipped) onMessage?.('Lines written as custom HTML were left as they are. Change those in HTML view.');
    if (next.text !== editor.value) editor.replaceText(next.text, next.start, next.end);
  };
  const lines = (patch: LineStyle) => run((text, start, end) => setLineStyle(text, start, end, patch));
  const mark = (tag: Mark) => run((text, start, end) => toggleMark(text, start, end, tag));
  // pressing a button must not drop the selection in the email
  const keep = (e: React.MouseEvent) => e.preventDefault();
  const button = 'h-6 rounded px-2 text-[11px] font-medium text-fg-2 hover:bg-tint/[0.06] hover:text-fg';

  return (
    <div role="toolbar" aria-label="Text size and style" className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-b-0 border-line bg-surface-2 px-2.5 py-1">
      <div className="flex items-center gap-0.5">
        <span className="mr-1 text-[11px] text-fg-3">Line size</span>
        {TEXT_SIZES.map((size) => (
          <button key={size.label} type="button" onMouseDown={keep} onClick={() => lines({ fontSize: size.value })} className={button}>
            {size.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-0.5">
        <button type="button" title="Grey text on this line" onMouseDown={keep} onClick={() => lines({ color: GREY })} className={button}>
          <span style={{ color: GREY }}>Grey</span>
        </button>
        <button type="button" title="Normal colour on this line" onMouseDown={keep} onClick={() => lines({ color: '' })} className={button}>
          Default colour
        </button>
      </div>
      <div className="flex items-center gap-0.5">
        {MARKS.map(([tag, label, Icon]) => (
          <button key={tag} type="button" title={label} aria-label={label} onMouseDown={keep} onClick={() => mark(tag)} className="rounded p-1.5 text-fg-3 hover:bg-tint/[0.06] hover:text-fg">
            <Icon className="h-3.5 w-3.5" />
          </button>
        ))}
      </div>
    </div>
  );
}
