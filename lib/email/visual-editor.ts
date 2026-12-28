/**
 * The Visual email editor's document: turns the editable text of a body (what htmlToEditableText
 * gives) into a page you can type in, where a link shows as its words and a picture as a picture,
 * and turns that page back into the same text.
 *
 * Nothing from the body is ever parsed as HTML by the browser: every node is made with
 * createElement from a fixed list of tags, and only checked picture addresses are copied onto it.
 * Each node remembers the exact source it came from, so text that wasn't edited is saved unchanged.
 */
import { sanitizeUrl, tokenizeMarkdownLinksAndImages } from './body-composer';
import { editorImageSrc } from './email-image-url';
import { GREY, parseStyle } from './text-style';

const TOKEN_RE = /<!--[\s\S]*?-->|<(style|script|title|head|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<![^>]*>|<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:"[^"]*"|'[^']*'|[^'">])*>/gi;

/** Tags drawn as themselves. Anything else in this list is drawn as a plain span or div. */
const INLINE_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'small', 'sup', 'sub', 'span', 'font', 'abbr', 'code', 'o:p']);
const BLOCK_TAGS = new Set([
  'p', 'div', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'ul', 'ol', 'li', 'blockquote',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'center', 'pre', 'body', 'html', 'colgroup',
]);
const VOID_TAGS = new Set(['br', 'img', 'hr', 'meta', 'link', 'col']);
/** Line breaks between these are layout in the source, not something to show. */
const SILENT_PARENTS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'ul', 'ol', 'colgroup']);

const escapeLabel = (label: string) => label.replace(/([\[\]\\])/g, '\\$1');

export const UNSUBSCRIBE_HREF_RE = /unsubscribe_url|unsubscribe_link|\{\{\s*unsubscribe\s*\}\}|\/api\/email\/unsubscribe/i;

export function cleanEditorLinkUrl(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  const withScheme = /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(trimmed) ? `https://${trimmed}` : trimmed;
  return sanitizeUrl(withScheme, { allowTemplateVars: true, allowInternalUnsubscribePath: true, allowMailtoTel: true });
}

export function readAttr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Sets or removes one attribute of a tag's source, leaving the rest of the tag as written. */
export function writeAttr(tag: string, name: string, value: string | null): string {
  const escaped = value === null ? '' : value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const re = new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'>]+)`, 'i');
  if (re.test(tag)) return tag.replace(re, () => (value === null ? '' : ` ${name}="${escaped}"`));
  if (value === null) return tag;
  return tag.replace(/\s*\/?>$/, (end) => ` ${name}="${escaped}"${end.includes('/') ? ' />' : '>'}`);
}

export interface PictureInfo {
  alt: string;
  url: string;
  width: number | null;
}

function pictureFromSource(raw: string): PictureInfo {
  if (raw.startsWith('<')) {
    const width = Number(readAttr(raw, 'width'));
    return { alt: readAttr(raw, 'alt') || '', url: readAttr(raw, 'src') || '', width: Number.isFinite(width) && width > 0 ? width : null };
  }
  const token = tokenizeMarkdownLinksAndImages(raw)[0];
  return token && token.kind === 'image' ? { alt: token.alt, url: token.url, width: null } : { alt: '', url: '', width: null };
}

export function pictureInfo(el: Element): PictureInfo {
  return pictureFromSource((el as HTMLElement).dataset.veRaw || '');
}

/** The new source of a picture after its description or width is changed. */
export function changePicture(raw: string, patch: { alt?: string; width?: number | null }): string {
  let next = raw;
  if (!raw.startsWith('<')) {
    // a short-form picture becomes a tag, so an emptied description or a width can be written down
    const now = pictureFromSource(raw);
    if (!now.url) return raw;
    next = writeAttr(writeAttr('<img />', 'src', now.url), 'alt', now.alt);
  }
  if (patch.alt !== undefined) next = writeAttr(next, 'alt', patch.alt);
  if (patch.width !== undefined) next = writeAttr(next, 'width', patch.width === null ? null : String(patch.width));
  return next;
}

/** Sets an element up as the picture for `raw`. Falls back to a labelled box when it can't be shown. */
function buildPicture(doc: Document, raw: string): HTMLElement {
  const info = pictureFromSource(raw);
  const label = info.alt || 'Picture';
  const chip = () => {
    const box = doc.createElement('span');
    box.className = 've-img ve-img-missing';
    box.contentEditable = 'false';
    box.dataset.veRaw = img.dataset.veRaw || raw;
    box.textContent = `Picture: ${label}`;
    return box;
  };
  const img = doc.createElement('img');
  img.className = 've-img';
  img.contentEditable = 'false';
  img.dataset.veRaw = raw;
  img.alt = label;
  img.draggable = false;
  if (info.width) img.setAttribute('width', String(Math.min(info.width, 2000)));
  const safe = sanitizeUrl(info.url, { allowTemplateVars: false });
  if (!safe || safe.includes('{{')) return chip();
  img.addEventListener('error', () => img.replaceWith(chip()), { once: true });
  img.src = editorImageSrc(safe);
  return img;
}

function markLink(el: HTMLElement, url: string) {
  const unsubscribe = UNSUBSCRIBE_HREF_RE.test(url);
  el.className = unsubscribe ? 've-link ve-link-unsubscribe' : 've-link';
  el.title = unsubscribe ? 'Unsubscribe link' : 'Link';
}

/** Shows a tag's size and emphasis. Only these are copied, so nothing in a body can load or cover anything. */
function showStyle(el: HTMLElement, css: string) {
  const style = parseStyle(css);
  for (const key of ['font-size', 'font-weight', 'font-style', 'text-decoration']) {
    if (style[key]) el.style.setProperty(key, style[key]);
  }
  // other colours are left alone: dark text written for a white email would vanish on the dark editor
  if (style.color?.toLowerCase() === GREY) el.style.color = GREY;
}

export function renderVisual(root: HTMLElement, text: string): void {
  const doc = root.ownerDocument;
  root.textContent = '';
  const stack: { tag: string; el: HTMLElement }[] = [];
  const parent = () => (stack.length ? stack[stack.length - 1].el : root);
  const parentTag = () => (stack.length ? stack[stack.length - 1].tag : '');
  const silent = (source: string) => parent().appendChild(doc.createComment(`ve:${source}`));

  const addPlain = (target: HTMLElement, value: string) => {
    value.split('\n').forEach((line, i) => {
      if (i > 0) {
        const br = doc.createElement('br');
        target.appendChild(br);
      }
      if (line) target.appendChild(doc.createTextNode(line));
    });
  };

  const addText = (value: string) => {
    if (!value) return;
    if (SILENT_PARENTS.has(parentTag()) && !value.trim()) return void silent(value);
    for (const token of tokenizeMarkdownLinksAndImages(value)) {
      if (token.kind === 'text') addPlain(parent(), token.text);
      else if (token.kind === 'image') parent().appendChild(buildPicture(doc, token.raw || ''));
      else {
        const link = doc.createElement('span');
        link.dataset.veUrl = token.url;
        link.dataset.veMd = token.raw || '';
        link.dataset.veLabel = token.label;
        markLink(link, token.url);
        addPlain(link, token.label);
        parent().appendChild(link);
      }
    }
  };

  const addTag = (source: string) => {
    const match = source.match(/^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/);
    const tag = match ? match[2].toLowerCase() : '';
    const known = tag === 'a' || INLINE_TAGS.has(tag) || BLOCK_TAGS.has(tag) || VOID_TAGS.has(tag);
    // "<john@acme.com>" and the like are words, not tags
    if (match && !known && !/^<(style|script|title|head|noscript|template)\b/i.test(source)) return addText(source);
    if (!match || !known) return void silent(source);

    if (match[1]) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          stack[i].el.dataset.veClose = source;
          stack.length = i;
          return;
        }
      }
      return void silent(source);
    }
    if (tag === 'img') {
      parent().appendChild(buildPicture(doc, source));
      return;
    }
    if (VOID_TAGS.has(tag)) {
      if (tag !== 'br' && tag !== 'hr') return void silent(source);
      const el = doc.createElement(tag);
      el.dataset.veRaw = source;
      parent().appendChild(el);
      return;
    }
    const drawn = tag === 'a' || tag === 'font' || tag === 'o:p' ? 'span' : tag === 'body' || tag === 'html' || tag === 'center' ? 'div' : tag;
    const el = doc.createElement(drawn);
    el.dataset.veOpen = source;
    el.dataset.veClose = '';
    showStyle(el, readAttr(source, 'style') || '');
    if (tag === 'a') markLink(el, readAttr(source, 'href') || '');
    parent().appendChild(el);
    stack.push({ tag, el });
  };

  const source = String(text || '').replace(/\r\n?/g, '\n');
  let last = 0;
  for (const match of source.matchAll(TOKEN_RE)) {
    addText(source.slice(last, match.index));
    addTag(match[0]);
    last = (match.index || 0) + match[0].length;
  }
  addText(source.slice(last));

  // lets the caret sit on an empty last line
  const filler = doc.createElement('br');
  filler.dataset.veFiller = '1';
  root.appendChild(filler);
}

export interface EditorPoint {
  node: Node;
  offset: number;
}

export interface SerializedVisual {
  text: string;
  /** Where each asked-for point falls in `text`, or null when it isn't inside the editor. */
  offsets: (number | null)[];
  /** Where each link starts and ends in `text`. */
  links: { start: number; end: number; el: HTMLElement }[];
}

export function serializeVisual(root: HTMLElement, points: (EditorPoint | null)[] = []): SerializedVisual {
  let out = '';
  const offsets: (number | null)[] = points.map(() => null);
  const links: SerializedVisual['links'] = [];
  const mark = (node: Node, offset: number) => {
    points.forEach((p, i) => {
      if (p && p.node === node && p.offset === offset) offsets[i] = out.length;
    });
  };

  const walkChildren = (node: Node, inLabel: boolean) => {
    const children = Array.from(node.childNodes);
    children.forEach((child, i) => {
      mark(node, i);
      walk(child, inLabel);
    });
    mark(node, children.length);
  };

  const walk = (node: Node, inLabel: boolean) => {
    if (node.nodeType === 3) {
      const clean = (v: string) => {
        const plain = v.replace(/\u00a0/g, ' ').replace(/\u200b/g, '');
        return inLabel ? escapeLabel(plain) : plain;
      };
      const data = (node as Text).data;
      points.forEach((p, i) => {
        if (p && p.node === node) offsets[i] = out.length + clean(data.slice(0, p.offset)).length;
      });
      out += clean(data);
      return;
    }
    if (node.nodeType === 8) {
      const data = (node as Comment).data;
      if (data.startsWith('ve:')) out += data.slice(3);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const { veRaw, veOpen, veUrl } = el.dataset;

    if (el.dataset.veFiller) return;
    if (veRaw !== undefined) {
      out += veRaw;
      return;
    }
    if (tag === 'br') {
      out += '\n';
      return;
    }
    if (tag === 'img') return; // a picture the editor didn't make: never saved

    if (veUrl !== undefined) {
      const start = out.length;
      out += '[';
      walkChildren(el, true);
      const label = out.slice(start + 1);
      if (!label) {
        out = out.slice(0, start); // all its words were deleted
        return;
      }
      out += `](${veUrl})`;
      const md = el.dataset.veMd;
      if (md && label === escapeLabel(el.dataset.veLabel || '')) out = out.slice(0, start) + md;
      links.push({ start, end: out.length, el });
      return;
    }

    if (veOpen !== undefined) {
      const start = out.length;
      out += veOpen;
      const inside = out.length;
      walkChildren(el, inLabel);
      const emptied = out.length === inside && /^<(a|b|strong|i|em|u|s|strike)\b|^<span style=/i.test(veOpen) && !/\s(name|id)\s*=/i.test(veOpen);
      if (emptied) {
        out = out.slice(0, start);
        return;
      }
      out += el.dataset.veClose || '';
      if (/^<a\b/i.test(veOpen)) links.push({ start, end: out.length, el });
      return;
    }

    // Nodes the browser added itself while someone typed.
    const wrap = tag === 'b' || tag === 'strong' ? 'strong' : tag === 'i' || tag === 'em' ? 'em' : tag === 'u' ? 'u' : '';
    if ((tag === 'div' || tag === 'p') && out && !out.endsWith('\n')) out += '\n';
    const start = out.length;
    if (wrap) out += `<${wrap}>`;
    const inside = out.length;
    walkChildren(el, inLabel);
    if (wrap) {
      if (out.length === inside) out = out.slice(0, start);
      else out += `</${wrap}>`;
    }
  };

  walkChildren(root, false);
  return { text: out, offsets, links };
}

/** The caret position that reads as `offset` characters into the serialized text. */
export function pointAt(root: HTMLElement, offset: number): EditorPoint {
  const candidates: EditorPoint[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      const length = (node as Text).data.length;
      for (let i = 0; i <= length; i++) candidates.push({ node, offset: i });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    if (el.dataset.veRaw !== undefined || el.tagName === 'BR' || el.tagName === 'IMG') return;
    const children = Array.from(el.childNodes);
    for (let i = 0; i <= children.length; i++) {
      if (!(i === children.length && el === root && (children[i - 1] as HTMLElement | undefined)?.dataset?.veFiller)) {
        candidates.push({ node: el, offset: i });
      }
      if (i < children.length) visit(children[i]);
    }
  };
  visit(root);
  const found = serializeVisual(root, candidates).offsets;
  // the first place at or after the offset, preferring a spot inside text
  let best: number | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const at = found[i];
    if (at === null || at < offset) continue;
    const bestAt = best === null ? Infinity : (found[best] as number);
    if (at < bestAt || (at === bestAt && candidates[best as number].node.nodeType !== 3 && candidates[i].node.nodeType === 3)) best = i;
  }
  return best === null ? { node: root, offset: Math.max(0, root.childNodes.length - 1) } : candidates[best];
}

/**
 * Puts a snippet into the text between `start` and `end`. A link, picture or unsubscribe line never
 * lands inside another link: it replaces the link being edited, or goes right after it.
 */
export function spliceSnippet(
  text: string,
  links: { start: number; end: number }[],
  snippet: string,
  start: number,
  end: number
): { text: string; caret: number } {
  const clamp = (n: number) => Math.max(0, Math.min(n, text.length));
  let a = clamp(Math.min(start, end));
  let b = clamp(Math.max(start, end));
  // a new line inside a link's words would break the link, so it counts too
  const standsAlone = /^(!?\[|<a\b|<img\b|<span\b)/i.test(snippet) || snippet.includes('\n');
  // Enter at the edge of a styled line starts a plain one, instead of carrying the style over
  if (snippet === '\n' && a === b) {
    const closing = text.slice(a).match(/^(?:<\/(?:span|strong|em|u|b|i|s)>)+/i)?.[0];
    const opening = text.slice(0, a).match(/(?:<(?:span|strong|em|u|b|i|s)\b[^>]*>)+$/i)?.[0];
    if (closing && /^(?:\n|$)/.test(text.slice(a + closing.length))) a = b = a + closing.length;
    else if (opening && /(?:\n|^)$/.test(text.slice(0, a - opening.length))) a = b = a - opening.length;
  }
  if (standsAlone) {
    for (const link of links) {
      const inside = (n: number) => n > link.start && n < link.end;
      if (a === b && inside(a)) a = b = link.end;
      else if (inside(a) || inside(b)) {
        a = Math.min(a, link.start);
        b = Math.max(b, link.end);
      }
    }
  }
  return { text: text.slice(0, a) + snippet + text.slice(b), caret: a + snippet.length };
}
