/**
 * Common slips in a hand-written email body, put right before it is shown or sent. Works on the
 * template only, before any lead's details are filled in, so lead data is never read as a link or
 * a tag. The preview and every campaign send run the same fixes.
 */

export const UNSUBSCRIBE_VARIABLE = '{{unsubscribe_url}}';

/** {{unsubscribe_url}}, {unsubscribe}, {{ Unsubscribe Link }}, {{unsubscribe-url}} and the like. */
const UNSUBSCRIBE_SPELLINGS = /\{\{?\s*unsubscribe(?:[\s_-]*(?:url|link))?\s*\}\}?/gi;
/** An unsubscribe address pasted from an earlier or test email belongs to one person. */
const PASTED_UNSUBSCRIBE =
  /(?:https?:\/\/[^\s"'<>()\[\]]*)?\/api\/email\/unsubscribe\?token=[A-Za-z0-9._%=-]*/gi;
/** {first_name}: one brace too few. {a|b} is a choice of words and is left alone. */
const SINGLE_BRACE_VARIABLE =
  /(?<!\{)\{\s*(first[ _]?name|last[ _]?name|company(?:[ _]name)?|job[ _]title|sender[ _](?:first[ _])?name|signature|website|email|phone)\s*\}(?!\})/gi;
const WEB_HOST = /^(?:www\.[^\s/]+|(?:[a-z0-9-]+\.)+(?:com|co|io|ai|net|org|in|tech|app|dev|uk|us|au|de|fr|ca|info|biz)(?=[/?#:]|$))/i;
const TAG = /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:"[^"]*"|'[^']*'|[^'">“”]|“[^“”]*”|‘[^‘’]*’|[“”])*>/g;

/** "www.acme.com/page" typed without https:// would otherwise lose its link. */
export function withWebScheme(url: string): string {
  const trimmed = String(url || '').trim();
  return WEB_HOST.test(trimmed) && !trimmed.includes('@') ? `https://${trimmed}` : trimmed;
}

/** Quotes pasted from a document, missing quotes and missing https:// inside one tag. */
function fixTag(tag: string): string {
  return tag
    .replace(/\b(href|src)\s*=\s*[“”]([^“”<>]*)[“”]/gi, '$1="$2"')
    .replace(/\b(href|src)\s*=\s*‘([^‘’<>]*)’/gi, "$1='$2'")
    .replace(/\b(href|src)\s*=\s*(?!["'])([^\s>]+?)(?=\s|\/>|>)/gi, '$1="$2"')
    .replace(/\b(href|src)\s*=\s*(["'])(.*?)\2/gi, (_m, name: string, quote: string, value: string) => {
      const fixed = /^unsubscribe(?:_url|_link)?$/i.test(value.trim()) ? UNSUBSCRIBE_VARIABLE : withWebScheme(value);
      return `${name}=${quote}${fixed}${quote}`;
    });
}

const linked = (words: string) => `<a href="${UNSUBSCRIBE_VARIABLE}">${words}</a>`;

/** A bare unsubscribe field would print a very long address: link a word instead. */
function linkBareUnsubscribe(text: string): string {
  return (
    text
      // "click here to unsubscribe {{unsubscribe_url}}", "Unsubscribe: {{…}}", "unsubscribe ({{…}})"
      .replace(
        /\b(unsubscribe|opt[ -]?out)((?:[ \t]+here)?)[ \t]*[:\-–—]?[ \t]*[(\[<]?[ \t]*\{\{unsubscribe_url\}\}[ \t]*[)\]>]?/gi,
        (_m, word: string, here: string) => linked(word + here)
      )
      .replace(/(href=")?\{\{unsubscribe_url\}\}/g, (match, inHref) => (inHref ? match : linked('Unsubscribe')))
  );
}

/** Runs `fix` over the words of a body: not over tags, [words](address) links or hidden blocks. */
function overWords(body: string, fix: (text: string, insideLink: boolean) => string): string {
  const skip = new RegExp(
    `<(style|script|title|head)\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>|<!--[\\s\\S]*?-->|${TAG.source}|!?\\[(?:\\\\.|[^\\]\\\\\\n])*\\]\\([^\\s)]*\\)`,
    'gi'
  );
  let out = '';
  let last = 0;
  let inLink = 0;
  for (const match of body.matchAll(skip)) {
    out += fix(body.slice(last, match.index), inLink > 0) + match[0];
    last = match.index! + match[0].length;
    if (/^<a\b/i.test(match[0])) inLink++;
    else if (/^<\/a\b/i.test(match[0])) inLink = Math.max(0, inLink - 1);
  }
  return out + fix(body.slice(last), inLink > 0);
}

export function fixAuthorSlips(body: string): string {
  let out = String(body || '')
    .replace(UNSUBSCRIBE_SPELLINGS, UNSUBSCRIBE_VARIABLE)
    .replace(PASTED_UNSUBSCRIBE, UNSUBSCRIBE_VARIABLE)
    .replace(SINGLE_BRACE_VARIABLE, (_m, name: string) => `{{${name.toLowerCase().replace(/ /g, '_')}}}`)
    // [words] (https://…): the space stops it being a link
    .replace(/(\[[^\[\]\n]+\])[ \t]+\((?=\s*(?:https?:\/\/|www\.|\{\{unsubscribe_url\}\}))/g, '$1(')
    // [words](unsubscribe_url) without braces, and [words](www.site.com) without https://
    .replace(/(\]\()\s*unsubscribe(?:_url|_link)?\s*(?=\))/gi, `$1${UNSUBSCRIBE_VARIABLE}`)
    .replace(/(\]\()([^\s)]+)(?=\))/g, (_m, open: string, url: string) => open + withWebScheme(url))
    .replace(TAG, fixTag);
  out = overWords(out, (text, insideLink) =>
    insideLink ? text.split(UNSUBSCRIBE_VARIABLE).join('Unsubscribe') : linkBareUnsubscribe(text)
  );
  return out;
}
