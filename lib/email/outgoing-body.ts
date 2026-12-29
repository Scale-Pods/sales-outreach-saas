/**
 * The last step before an email leaves: what a campaign send, a test send and a placement test all
 * put on the wire, so the preview and the inbox can't drift apart. Pure text in, text out.
 */
import { decodeEntities, htmlToPlainText } from './html-to-text';

const BLOCK_NAMES = 'p|div|table|thead|tbody|tfoot|tr|td|th|ul|ol|li|h[1-6]|blockquote|pre|center|hr';
/** The tags that mean the author already laid the email out themselves. */
const LAID_OUT_RE = /<(p|div|table|ul|ol|blockquote|h[1-6])\b/i;

const newlinesToBreaks = (text: string) =>
  text.replace(/(<br\s*\/?>)?\r?\n/gi, (_m, br) => (br ? `${br}\n` : '<br />\n'));

/**
 * Keeps the line breaks the author typed. A body with no layout tags gets one break per line. In a
 * body that mixes plain lines with a list or a paragraph, only the plain lines between them do.
 */
export function keepLineBreaks(html: string): string {
  const body = String(html || '');
  if (!LAID_OUT_RE.test(body)) return newlinesToBreaks(body);
  // a whole designed email: its source line breaks are only source formatting
  if (/<(!doctype|html|body|table|style)\b/i.test(body)) return body;

  const parts = body.split(new RegExp(`(<\\/?(?:${BLOCK_NAMES})\\b[^>]*>)`, 'i'));
  let depth = 0;
  return parts
    .map((part, i) => {
      if (i % 2) {
        if (!/^<hr\b/i.test(part) && !part.endsWith('/>')) depth = Math.max(0, depth + (part.startsWith('</') ? -1 : 1));
        return part;
      }
      if (depth > 0 || !part.trim()) return part;
      const [, lead, words, tail] = part.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
      return lead + newlinesToBreaks(words) + tail;
    })
    .join('');
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const bare = (value: string) => value.trim().replace(/^(mailto:|tel:|https?:\/\/)/i, '').replace(/\/+$/, '').toLowerCase();

/**
 * A "plain" email: no styling, pictures or tracking, so it reads like one typed by hand. Text alone
 * can't hide an address behind words, so when a link has its own words ("unsubscribe") the email
 * carries them as a bare-bones HTML part, with a text copy added by the mail transport. With no
 * such link it goes as text only.
 */
export function plainEmail(html: string): { body: string; isHtml: boolean } {
  const links: { href: string; label: string }[] = [];
  let text = String(html || '')
    // the marks used below, which a lead's imported details could carry
    .replace(/[\u0002\u0003]/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    // as a browser reads it: a line break in the source is a space, <br> is the line break
    .replace(/<br\b[^>]*>[ \t]*(\r?\n)?/gi, '\u0003')
    .replace(/\r?\n/g, ' ')
    .replace(/\u0003/g, '\n')
    .replace(/<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (_m, _q, href: string, inner: string) => {
      const label = decodeEntities(inner.replace(/<[^>]+>/g, '')).trim();
      const target = decodeEntities(href.trim());
      if (!label) return '';
      return `\u0002${links.push({ href: target, label }) - 1}\u0002`;
    })
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(p|h[1-6]|ul|ol|table|blockquote)>/gi, '\n\n')
    .replace(/<\/(div|tr)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' ')
    .replace(/<(p|div|h[1-6]|ul|ol|table|tr|blockquote|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '');
  text = decodeEntities(text)
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const slots = /\u0002(\d+)\u0002/g;
  if (!links.some((l) => bare(l.label) !== bare(l.href))) {
    return { body: text.replace(slots, (_m, i) => links[Number(i)].label), isHtml: false };
  }
  const body = escapeHtml(text)
    .replace(slots, (_m, i) => {
      const { href, label } = links[Number(i)];
      return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
    })
    .replace(/\n/g, '<br>');
  return { body: `<div dir="ltr">${body}</div>`, isHtml: true };
}

/** A wide picture shrinks to the reader's screen, as it does in the preview. */
function fitPictures(html: string): string {
  return html.replace(/<img\b(?![^>]*\sstyle\s*=)/gi, '<img style="max-width:100%;height:auto"');
}

/** The body as it goes on the wire. */
export function finishOutgoingBody(html: string, plain: boolean): { body: string; isHtml: boolean } {
  return plain ? plainEmail(html) : { body: fitPictures(html), isHtml: true };
}

/**
 * What the app keeps of a sent email: the HTML as it went, and a readable text copy (line breaks
 * kept, without the long unsubscribe and click-counting addresses).
 */
export function storedCopy(body: string, isHtml: boolean): { body_html: string; body_text: string } {
  if (!isHtml) {
    return { body_html: `<p>${escapeHtml(body).replace(/\r?\n/g, '<br/>')}</p>`, body_text: body };
  }
  const readable = body.replace(
    /<a\b[^>]*?\bhref\s*=\s*(["'])[^"']*(?:\/api\/email\/unsubscribe|\/api\/email\/t\/c\/)[^"']*\1[^>]*>([\s\S]*?)<\/a>/gi,
    '$2'
  );
  return { body_html: body, body_text: htmlToPlainText(keepLineBreaks(readable).replace(/<br\b[^>]*>\n/gi, '<br>')) };
}
