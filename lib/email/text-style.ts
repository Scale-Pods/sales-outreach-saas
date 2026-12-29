/**
 * Size, colour and emphasis for the email body, written into the editor's text as plain inline tags
 * that every mail app understands. Size and grey apply to whole lines; bold, italic and underline
 * to the chosen words. Nothing here reads or writes the page: text and a selection in, the same out.
 */

export const TEXT_SIZES = [
  { label: 'Small', value: '11px' },
  { label: 'Normal', value: '' },
  { label: 'Large', value: '18px' },
  { label: 'Huge', value: '24px' },
] as const;

export const GREY = '#6b7280';

export type Mark = 'strong' | 'em' | 'u';
/** An empty string takes that setting off; leaving it out keeps what is there. */
export type LineStyle = { fontSize?: string; color?: string };
export type Styled = { text: string; start: number; end: number; skipped: boolean };

const BLOCK_RE = /<\/?(?:p|div|table|thead|tbody|tfoot|tr|td|th|ul|ol|li|h[1-6]|blockquote|center|pre)\b/i;
const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const VOID_RE = /^(?:br|img|hr|meta|link|col)$/i;
/** Links, pictures, tags and variables: a new tag never lands inside one. */
const WHOLE_RE = /!?\[(?:\\.|[^\]\\])*\]\([^\s)]*\)|<[^>]*>|\{\{[^{}]*\}\}|\{[^{}]*\}/g;
const WRAP_RE = /^<span style="([^"]*)">([\s\S]*)<\/span>$/;
const CLOSE_WRAP = '</span>';

export function balanced(text: string): boolean {
  const open: string[] = [];
  for (const m of text.matchAll(TAG_RE)) {
    const name = m[2].toLowerCase();
    if (VOID_RE.test(name) || m[3].trim().endsWith('/')) continue;
    if (!m[1]) open.push(name);
    else if (open.pop() !== name) return false;
  }
  return open.length === 0;
}

export function parseStyle(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of css.split(';')) {
    const at = part.indexOf(':');
    if (at > 0) out[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim();
  }
  return out;
}

/** The line as its outer style wrapper (if it has one) and what is inside. */
function unwrap(line: string): { style: Record<string, string>; inner: string; open: number } {
  const m = line.match(WRAP_RE);
  if (!m || !balanced(m[2])) return { style: {}, inner: line, open: 0 };
  return { style: parseStyle(m[1]), inner: m[2], open: line.length - m[2].length - CLOSE_WRAP.length };
}

/** The lines a selection touches, as [start, end) offsets into the text. */
function linesIn(text: string, start: number, end: number): [number, number][] {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  // a selection that stops at the start of a line doesn't include it
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const lines: [number, number][] = [];
  let at = start === 0 ? 0 : from;
  for (;;) {
    const next = text.indexOf('\n', at);
    const stop = next === -1 ? text.length : next;
    lines.push([at, stop]);
    if (stop >= last || next === -1) return lines;
    at = next + 1;
  }
}

/** Sets or removes size and colour on every line the selection touches. */
export function setLineStyle(text: string, start: number, end: number, patch: LineStyle): Styled {
  let out = text;
  let skipped = false;
  let first: number | null = null;
  let last = end;
  let caret = start;
  for (const [ls, le] of linesIn(text, start, end).reverse()) {
    const line = out.slice(ls, le);
    if (!line.trim()) continue;
    if (BLOCK_RE.test(line) || !balanced(line)) {
      skipped = true;
      continue;
    }
    const { style, inner, open } = unwrap(line);
    for (const [key, value] of [['font-size', patch.fontSize], ['color', patch.color]] as const) {
      if (value === undefined) continue;
      if (value) style[key] = value;
      else delete style[key];
    }
    const css = Object.entries(style).map(([k, v]) => `${k}:${v}`).join(';');
    const head = css ? `<span style="${css}">` : '';
    const next = css ? `${head}${inner}${CLOSE_WRAP}` : inner;
    out = out.slice(0, ls) + next + out.slice(le);
    const delta = next.length - line.length;
    if (first === null) last = ls + head.length + inner.length;
    else last += delta;
    first = ls + head.length;
    if (start === end) caret = Math.max(ls + head.length, Math.min(ls + head.length + inner.length, start + head.length - open));
  }
  if (first === null) return { text, start, end, skipped };
  return start === end ? { text: out, start: caret, end: caret, skipped } : { text: out, start: first, end: last, skipped };
}

/** How many of a tag are still open where a piece of a line begins. */
function depthOf(before: string, tag: Mark): number {
  return (before.match(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))?.length || 0) - (before.match(new RegExp(`</${tag}>`, 'gi'))?.length || 0);
}

/** Puts bold, italic or underline on the chosen words (the whole line when none are), or takes it off. */
export function toggleMark(text: string, start: number, end: number, tag: Mark): Styled {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  let skipped = false;
  const pieces: { from: number; to: number; line: number }[] = [];
  for (const [ls, le] of linesIn(text, start, end)) {
    const line = text.slice(ls, le);
    if (!line.trim()) continue;
    if (BLOCK_RE.test(line)) {
      skipped = true;
      continue;
    }
    const wrap = unwrap(line);
    const cs = ls + wrap.open;
    const ce = cs + wrap.inner.length;
    let from = start === end ? cs : Math.max(cs, Math.min(start, ce));
    let to = start === end ? ce : Math.max(cs, Math.min(end, ce));
    for (const m of line.matchAll(WHOLE_RE)) {
      const a = ls + (m.index || 0);
      const b = a + m[0].length;
      if (from > a && from < b) from = Math.max(cs, a);
      if (to > a && to < b) to = Math.min(ce, b);
    }
    while (from < to && /\s/.test(text[from])) from++;
    while (to > from && /\s/.test(text[to - 1])) to--;
    if (from >= to) continue;
    if (!balanced(text.slice(from, to))) {
      if (!balanced(wrap.inner)) {
        skipped = true;
        continue;
      }
      from = cs;
      to = ce;
    }
    pieces.push({ from, to, line: ls });
  }
  if (!pieces.length) return { text, start, end, skipped };

  const isOn = (p: { from: number; to: number; line: number }) => {
    const seg = text.slice(p.from, p.to);
    return depthOf(text.slice(p.line, p.from), tag) > 0 || (seg.startsWith(open) && seg.endsWith(close));
  };
  const remove = isOn(pieces[0]);
  const strip = new RegExp(`</?${tag}>`, 'gi');
  let out = text;
  let first = pieces[0].from;
  let last = pieces[pieces.length - 1].to;
  for (const p of [...pieces].reverse()) {
    const inside = depthOf(text.slice(p.line, p.from), tag) > 0;
    const seg = out.slice(p.from, p.to).replace(strip, '');
    const next = remove ? (inside ? `${close}${seg}${open}` : seg) : inside ? out.slice(p.from, p.to) : `${open}${seg}${close}`;
    let before = out.slice(0, p.from);
    let after = out.slice(p.to);
    let at = p.from;
    let body = next;
    // tags left with nothing between them go
    if (remove && inside) {
      if (before.endsWith(open)) {
        before = before.slice(0, -open.length);
        body = body.slice(close.length);
        at -= open.length;
      }
      if (after.startsWith(close)) {
        after = after.slice(close.length);
        body = body.slice(0, -open.length);
      }
    }
    const delta = before.length + body.length + after.length - out.length;
    out = before + body + after;
    if (p === pieces[pieces.length - 1]) last = at + body.length;
    else last += delta;
    first = at;
  }
  return { text: out, start: first, end: last, skipped };
}

const INLINE_RE = /^(?:span|strong|b|em|i|u|s)$/i;

/** A style that runs over a blank line is closed and opened again, so each paragraph stands alone. */
export function balanceParagraphs(blocks: string[]): string[] {
  let carried: { name: string; tag: string }[] = [];
  return blocks.map((block) => {
    const head = carried.map((c) => c.tag).join('');
    const open = [...carried];
    for (const m of block.matchAll(TAG_RE)) {
      const name = m[2].toLowerCase();
      if (!INLINE_RE.test(name) || m[3].trim().endsWith('/')) continue;
      if (!m[1]) open.push({ name, tag: m[0] });
      else {
        const at = open.map((o) => o.name).lastIndexOf(name);
        if (at >= 0) open.splice(at, 1);
      }
    }
    carried = open;
    return head + block + [...open].reverse().map((o) => `</${o.name}>`).join('');
  });
}
