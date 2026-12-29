/**
 * Small, dependency-free HTML → plain text converter for the text/plain part of
 * outgoing mail. Spam filters score HTML-only mail worse, and some clients show
 * only the text part, so it should read naturally: paragraphs, line breaks,
 * list bullets and link targets are kept; tags, styles and scripts are dropped.
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', middot: '·',
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return match;
      try { return String.fromCodePoint(n); } catch { return match; }
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

export function htmlToPlainText(html: string | null | undefined): string {
  if (!html) return '';
  let s = String(html);
  // Drop invisible content entirely.
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style|head|title)[^>]*>[\s\S]*?<\/\1>/gi, '');
  // Tracking pixels and other images carry no readable text.
  s = s.replace(/<img\b[^>]*>/gi, '');
  // Links: keep the text and show the target when it differs.
  s = s.replace(/<a\b[^>]*?href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (_m, _q, href: string, inner: string) => {
    const text = inner.replace(/<[^>]+>/g, '').trim();
    const target = decodeEntities(href.trim());
    if (!target || /^(javascript|data):/i.test(target)) return text;
    const plainTarget = target.replace(/^mailto:/i, '');
    if (!text) return plainTarget;
    if (decodeEntities(text) === plainTarget || decodeEntities(text) === target) return text;
    return `${text} (${plainTarget})`;
  });
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<li\b[^>]*>/gi, '\n- ');
  s = s.replace(/<\/(p|div|h[1-6]|ul|ol|table|tr|blockquote|section|article)>/gi, '\n\n');
  s = s.replace(/<(p|div|h[1-6]|ul|ol|table|tr|blockquote|section|article)\b[^>]*>/gi, '\n');
  s = s.replace(/<\/(td|th)>/gi, ' ');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  // Normalise whitespace: trim each line, collapse runs of blank lines.
  s = s.replace(/\r\n?/g, '\n').replace(/[ \t\f\v ]+/g, ' ');
  s = s.split('\n').map((line) => line.trim()).join('\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}
