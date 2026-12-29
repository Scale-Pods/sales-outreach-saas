/**
 * A reply is Markdown, then the line "<<next>>" and suggested follow-ups. This shows the Markdown as it
 * is written and never lets the marker or what follows it through. Older JSON replies are still read.
 */
export const NEXT_MARK = '<<next>>';

export function createAnswerStream(emit: (delta: string) => void) {
  let text = '';
  let sent = 0;
  let json: boolean | null = null;

  const upTo = (final: boolean) => {
    const mark = text.indexOf(NEXT_MARK);
    if (mark >= 0) return mark;
    if (final) return text.length;
    // hold back a tail that could still turn out to be the marker
    for (let n = Math.min(NEXT_MARK.length - 1, text.length); n > 0; n--) {
      if (NEXT_MARK.startsWith(text.slice(-n))) return text.length - n;
    }
    return text.length;
  };
  const flush = (final: boolean) => {
    if (json === null) {
      const start = text.trimStart();
      if (!start || (start.startsWith('`') && start.length < 7 && !final)) return;
      json = start.startsWith('{') || start.startsWith('```json');
    }
    if (json) return;
    const end = upTo(final);
    if (end > sent) {
      emit(text.slice(sent, end));
      sent = end;
    }
  };

  return {
    push: (delta: string) => {
      text += delta;
      flush(false);
    },
    end: () => flush(true),
    reset: () => {
      text = '';
      sent = 0;
      json = null;
    },
    /** whether any words went out */
    shown: () => sent > 0,
  };
}

const cleanSteps = (list: unknown[]) =>
  list
    .map((s) => String(s ?? '').replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((s) => s.length > 0 && s.length <= 120)
    .slice(0, 4);

export function splitAnswer(rawText: string): { content: string; nextSteps: string[] } {
  const raw = String(rawText || '').trim();
  const unfenced = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  if (unfenced.startsWith('{')) {
    try {
      const parsed = JSON.parse(unfenced);
      if (typeof parsed?.content === 'string') {
        const list = Array.isArray(parsed.next_steps) ? parsed.next_steps : Array.isArray(parsed.follow_up_suggestions) ? parsed.follow_up_suggestions : [];
        return { content: parsed.content.trim(), nextSteps: cleanSteps(list) };
      }
    } catch {
      // not JSON after all
    }
  }
  const [content, ...rest] = raw.split(NEXT_MARK);
  return { content: content.trim(), nextSteps: cleanSteps(rest.join('\n').split('\n')) };
}
