/**
 * Pure conversion, URL-sanitization, and Markdown<->HTML helpers for the Campaign Body Editor.
 * Keeps Visual mode free of raw <p>/<br> HTML tags while preserving
 * links, images, custom-text {{unsubscribe_url}} links, and legacy raw HTML blocks cleanly.
 */

import crypto from 'crypto';
import { ALL_OFFICIAL_VARIABLES, renderEmailTemplate } from './spintax';
import {
  FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT,
  FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX,
  flattenHtmlForPlainText,
  hasUnsubscribeLink,
} from './unsubscribe';
import { rewriteStoredImageUrls } from './email-image-url';
import { GREY, balanceParagraphs, parseStyle } from './text-style';
import { getPublicLinkBase } from './app-url';
import { fixAuthorSlips, withWebScheme } from './author-fixes';

export {
  hasUnsubscribeLink,
  FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX,
  FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT,
};

const SAMPLE_PREVIEW_VARS: Record<string, string> = {
  first_name: 'Alex',
  last_name: 'Rivera',
  company: 'Acme Corp',
  job_title: 'VP of Sales',
  title: 'VP of Sales',
  email: 'alex.rivera@acme.io',
  phone: '+1 (555) 014-8820',
  website: 'https://acme.io',
  sender_first_name: 'Sam',
  sender_name: 'Sam Taylor',
  signature: 'Best,\nSam Taylor',
  unsubscribe_url: 'https://sales.scalepods.tech/api/email/unsubscribe?token=preview',
};

const KNOWN_URL_TEMPLATE_VARS = new Set<string>([
  ...(ALL_OFFICIAL_VARIABLES as readonly string[]),
  'unsubscribe_url',
  'unsubscribe_link',
  'unsubscribe',
]);

// Legacy HTML tags preserved verbatim as opaque tokens in Visual mode (never <script>, <iframe>, <svg>, etc.)
const SAFE_OPAQUE_TAG_NAME =
  /^(?:a|img|span|strong|b|em|i|u|s|br|hr|p|div|table|thead|tbody|tfoot|tr|td|th|h[1-6]|ul|ol|li|blockquote)$/i;

const BARE_HOSTNAME_PATTERN =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{2,5})?(?:[/?#][^\s]*)?$/i;

export function decodeBasicHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

export function escapeBasicHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMarkdownLinkLabel(label: string): string {
  return String(label || '').replace(/([\[\]\\])/g, '\\$1');
}

function unescapeMarkdownLinkLabel(label: string): string {
  return String(label || '').replace(/\\([\[\]\\])/g, '$1');
}

function isAllowedTemplateUrlVariable(keyRaw: string): boolean {
  const clean = keyRaw.replace(/^(?:custom_variables|custom_fields)\./i, '').trim();
  if (!clean || /^random$/i.test(clean)) return false;
  if (KNOWN_URL_TEMPLATE_VARS.has(clean.toLowerCase())) return true;
  // Custom fields imported from CSV/CRM (must be pure identifier slug)
  return /^[a-zA-Z0-9_.-]+$/.test(clean);
}

/**
 * Normalizes bare hostnames coming ONLY from variable resolution (`example.com`, `www.example.com`)
 * to `https://<value>` while never adding `https://` to explicit schemes or non-hostnames.
 */
export function normalizeVariableResolvedUrl(rawResolved: string): string {
  const trimmed = String(rawResolved || '')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]+/g, '')
    .trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return trimmed;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  if (BARE_HOSTNAME_PATTERN.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function isValidMailtoUrl(stripped: string): boolean {
  const match = stripped.match(/^mailto:([^?#]+)(?:\?[^#]*)?$/i);
  if (!match) return false;
  const addrPart = decodeURIComponentSafe(match[1]).trim();
  // Support single or comma-separated plausible email addresses cleanly
  const recipients = addrPart.split(',').map((s) => s.trim()).filter(Boolean);
  return (
    recipients.length > 0 &&
    recipients.every((email) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(email))
  );
}

function isValidTelUrl(stripped: string): boolean {
  const match = stripped.match(/^tel:(.+)$/i);
  if (!match) return false;
  const phonePart = decodeURIComponentSafe(match[1]).trim();
  if (!/^[+\d().\-\s]{3,32}$/.test(phonePart)) return false;
  return (phonePart.match(/\d/g) || []).length >= 3;
}

function decodeURIComponentSafe(val: string): string {
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

/**
 * Shared security-critical URL sanitizer.
 * - Strips ASCII control chars, zero-width chars, and whitespace before inspection.
 * - Inspects ONLY the URL scheme / host boundary (never rejects safe query/fragment text like `?redirect=javascript%3A...`).
 * - Rejects protocol-relative `//`, `javascript:`, `vbscript:`, `data:`, `file:`, `ftp:`, and obfuscated/entity schemes.
 * - Allowlists `http:` and `https:` strictly by default; `mailto:` and `tel:` are allowed ONLY when
 *   `allowMailtoTel: true` (legacy/render/send <a> links), keeping editor link/image insertion http(s)-only.
 */
export function sanitizeUrl(
  rawUrl: string | null | undefined,
  opts?: {
    allowTemplateVars?: boolean;
    allowInternalUnsubscribePath?: boolean;
    allowMailtoTel?: boolean;
  }
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  const trimmedInput = rawUrl.trim();
  if (!trimmedInput) return null;

  // Reject HTML-entity-obfuscated schemes like `&#106;avascript:`
  const entityDecoded = decodeBasicHtmlEntities(trimmedInput);
  const stripped = entityDecoded
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF\s]+/g, '')
    .trim();
  if (!stripped) return null;

  // Reject protocol-relative URLs (//evil.com)
  if (stripped.startsWith('//')) return null;

  // Inspect ONLY the scheme prefix (up to first ':' or '/','?','#') so query/fragment payloads aren't false positives
  const beforeDelimiter = stripped.split(/[/?#]/)[0] || stripped;
  const decodedSchemePrefix = decodeURIComponentSafe(beforeDelimiter).replace(
    /[\u0000-\u001F\u007F\u200B-\u200D\uFEFF\s]+/g,
    ''
  );
  if (
    decodedSchemePrefix.startsWith('//') ||
    /^(?:javascript|vbscript|data|file|ftp|blob|about):/i.test(beforeDelimiter) ||
    /^(?:javascript|vbscript|data|file|ftp|blob|about):/i.test(decodedSchemePrefix)
  ) {
    return null;
  }

  // Allow relative internal unsubscribe path strictly when requested
  if (
    opts?.allowInternalUnsubscribePath &&
    /^\/(?:api\/email\/)?unsubscribe(?:\?|$)/i.test(stripped)
  ) {
    return stripped;
  }

  // Allow pure known {{variable}} template placeholder ONLY when allowTemplateVars is enabled
  if (opts?.allowTemplateVars) {
    const pureVarMatch = entityDecoded
      .trim()
      .match(/^\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*\|\s*[^}]+)?\s*\}\}$/);
    if (pureVarMatch && isAllowedTemplateUrlVariable(pureVarMatch[1])) {
      return entityDecoded.trim();
    }
    if (
      /^https?:\/\/\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*\|\s*[^}]+)?\s*\}\}(?:\/[^\s<>"']*)?$/i.test(
        stripped
      )
    ) {
      const varPart = stripped.match(/\{\{\s*([a-zA-Z0-9_.-]+)/);
      if (varPart && isAllowedTemplateUrlVariable(varPart[1])) {
        return stripped;
      }
    }
  }

  if (opts?.allowMailtoTel) {
    if (/^mailto:/i.test(stripped)) {
      return isValidMailtoUrl(stripped) ? stripped : null;
    }
    if (/^tel:/i.test(stripped)) {
      // Preserve single spaces cleanly inside tel: URIs when authored as `tel:+1 (555) 123-4567`
      const cleanTel = entityDecoded.replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]+/g, '').trim();
      return isValidTelUrl(cleanTel) ? cleanTel : null;
    }
  }

  try {
    const parsed = new URL(stripped);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    // Preserve exact validated URL string to avoid introducing unexpected trailing `/` drift
    return stripped;
  } catch {
    return null;
  }
}

/**
 * Render/send-time HTML URL re-validator.
 * - Drops any resolved <a href="..."> whose URL fails `sanitizeUrl(..., { allowMailtoTel: true })` to plain text.
 * - Drops any <img src="..."> whose URL fails `http(s)` `sanitizeUrl` (replaced with alt text).
 */
export function sanitizeRenderedHtmlUrls(html: string): string {
  if (!html) return '';

  // 1. Re-validate all anchors (http, https, valid mailto/tel, and internal unsubscribe)
  const afterAnchors = String(html).replace(
    /<a\b([^>]*?)href=(["'])(.*?)\2([^>]*)>([\s\S]*?)<\/a>/gi,
    (full, _before: string, _q: string, rawHref: string, _after: string, innerHtml: string) => {
      const decodedHref = decodeBasicHtmlEntities(String(rawHref || '').trim());
      if (
        sanitizeUrl(decodedHref, {
          allowTemplateVars: false,
          allowInternalUnsubscribePath: true,
          allowMailtoTel: true,
        })
      ) {
        return full;
      }
      const plainLabel = decodeBasicHtmlEntities(innerHtml.replace(/<[^>]+>/g, ''));
      return escapeBasicHtmlEntities(plainLabel);
    }
  );

  // 2. Re-validate all images (strict http/https only)
  return afterAnchors.replace(/<img\b([^>]*)>/gi, (full, attrs: string) => {
    const srcMatch = attrs.match(/\bsrc=(["'])(.*?)\1/i);
    const decodedSrc = srcMatch ? decodeBasicHtmlEntities(srcMatch[2].trim()) : '';
    if (sanitizeUrl(decodedSrc, { allowTemplateVars: false })) {
      return full;
    }
    const altMatch = attrs.match(/\balt=(["'])(.*?)\1/i);
    return altMatch && altMatch[2]
      ? escapeBasicHtmlEntities(decodeBasicHtmlEntities(altMatch[2]))
      : '';
  });
}

/**
 * Lead values come from imports, paid searches and the API, so inside the body they are written as
 * text: a company name holding a tag can't add a link, a picture or anything else to the email.
 */
export function leadAsText<T>(value: T, depth = 0): T {
  if (typeof value === 'string') {
    return value.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') as T;
  }
  if (!value || typeof value !== 'object' || depth > 2) return value;
  if (Array.isArray(value)) return value.map((v) => leadAsText(v, depth + 1)) as T;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, leadAsText(v, depth + 1)])) as T;
}

/** Pictures saved with the storage address go out with the app's own address instead. */
function withAppImageAddress(html: string): string {
  const storage = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const base = getPublicLinkBase();
  return base.reachable ? rewriteStoredImageUrls(html, storage, base.origin) : html;
}

/**
 * [words](address) and ![alt](picture) still in a body (typed in HTML mode, say) would arrive as
 * those brackets. One that isn't a safe address stays as written.
 */
function writtenLinksToTags(body: string): string {
  return tokenizeMarkdownLinksAndImages(body)
    .map((tok) => {
      if (tok.kind === 'text') return tok.text;
      const url =
        tok.kind === 'image'
          ? sanitizeUrl(tok.url, { allowTemplateVars: false })
          : sanitizeUrl(tok.url, { allowTemplateVars: true, allowInternalUnsubscribePath: true, allowMailtoTel: true });
      if (!url) return tok.raw || '';
      return tok.kind === 'image'
        ? `<img src="${escapeBasicHtmlEntities(url)}" alt="${escapeBasicHtmlEntities(tok.alt)}" />`
        : `<a href="${escapeBasicHtmlEntities(url)}">${tok.label.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</a>`;
    })
    .join('');
}

/**
 * Render/send-time pipeline shared by live dispatch and test-send:
 * 1) Preserves author's {{unsubscribe_url}} placeholders via a per-send unforgeable slot
 * 2) Pre-normalizes variable-resolved attribute URLs (e.g. `website = "example.com"` -> `https://example.com`)
 * 3) Resolves variables & Spintax via `renderEmailTemplate` (preventing lead data from injecting {{unsubscribe_url}})
 * 4) Restores the author unsubscribe slot -> signed per-recipient `unsubscribeUrl`
 * 5) Enforces `sanitizeRenderedHtmlUrls` (dropping untrusted schemes like `javascript:` to plain text, keeping mailto/tel)
 */
export function renderSafeEmailTemplate(params: {
  subjectTemplate: string;
  bodyTemplate: string;
  lead: Record<string, any>;
  sender?: Record<string, any>;
  unsubscribeUrl: string;
  /** Picks the spintax options. A seeded source gives the same words every time (test preview and send). */
  random?: () => number;
}): { subject: string; body: string } {
  const unsubSlot = `__SP_UNSUB_SLOT_${crypto.randomBytes(6).toString('hex')}__`;
  const authorUnsubPattern =
    /\{\{\s*(?:unsubscribe_url|unsubscribe_link|unsubscribe)\s*\}\}|\{\s*unsubscribe_url\s*\}/gi;

  const subjectWithEmptyUnsub = String(params.subjectTemplate || '').replace(
    authorUnsubPattern,
    ''
  );
  const bodyProtected = writtenLinksToTags(fixAuthorSlips(String(params.bodyTemplate || ''))).replace(
    authorUnsubPattern,
    unsubSlot
  );

  // Normalize bare hostnames ONLY when a {{var}} sits inside href="..." or src="..."
  const bodyAttrNormalized = bodyProtected.replace(
    /\b(href|src)=(["'])(.*?)\2/gi,
    (_full, attrName: string, quote: string, attrVal: string) => {
      if (attrVal.includes(unsubSlot) || !attrVal.includes('{{')) {
        return `${attrName}=${quote}${attrVal}${quote}`;
      }
      const resolvedAttr = renderEmailTemplate(attrVal, params.lead, params.sender, params.random);
      const normalized = normalizeVariableResolvedUrl(resolvedAttr);
      return `${attrName}=${quote}${escapeBasicHtmlEntities(normalized)}${quote}`;
    }
  );

  const subject = renderEmailTemplate(subjectWithEmptyUnsub, params.lead, params.sender, params.random);
  let body = renderEmailTemplate(bodyAttrNormalized, leadAsText(params.lead), params.sender, params.random);

  // Also restore unsub slot AFTER lead vars & Spintax are resolved (lead {{unsubscribe_url}} strings are already gone)
  body = body.split(unsubSlot).join(params.unsubscribeUrl);
  body = sanitizeRenderedHtmlUrls(body);
  body = withAppImageAddress(body);

  return { subject, body };
}

/**
 * Shared deterministic parser for `[Label](url)` and `![Alt](src)`.
 */
export type MarkdownMediaToken =
  | { kind: 'text'; text: string }
  | { kind: 'link'; label: string; url: string; raw?: string }
  | { kind: 'image'; alt: string; url: string; raw?: string };

function tryParseLinkOrImageAt(
  input: string,
  startIdx: number
): { token: MarkdownMediaToken; nextIdx: number } | null {
  const isImage = input[startIdx] === '!' && input[startIdx + 1] === '[';
  const openBracketIdx = isImage ? startIdx + 1 : startIdx;
  if (input[openBracketIdx] !== '[') return null;

  let i = openBracketIdx + 1;
  let bracketDepth = 1;
  while (i < input.length && bracketDepth > 0) {
    const ch = input[i];
    if (ch === '\\' && i + 1 < input.length) {
      i += 2;
      continue;
    }
    if (ch === '[') bracketDepth++;
    else if (ch === ']') {
      bracketDepth--;
      if (bracketDepth === 0) break;
    }
    i++;
  }

  if (bracketDepth !== 0 || i >= input.length) return null;
  const closeBracketIdx = i;
  if (input[closeBracketIdx + 1] !== '(') return null;

  let j = closeBracketIdx + 2;
  let parenDepth = 1;
  while (j < input.length && parenDepth > 0) {
    const ch = input[j];
    if (ch === '\\' && j + 1 < input.length) {
      j += 2;
      continue;
    }
    if (/\s/.test(ch)) {
      return null;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') {
      parenDepth--;
      if (parenDepth === 0) break;
    }
    j++;
  }

  if (parenDepth !== 0 || j >= input.length) return null;

  const rawLabel = input.slice(openBracketIdx + 1, closeBracketIdx);
  const rawUrl = input.slice(closeBracketIdx + 2, j).trim();
  if (!rawUrl) return null;

  const cleanLabel = unescapeMarkdownLinkLabel(rawLabel);
  if (isImage) {
    return {
      token: { kind: 'image', alt: cleanLabel, url: rawUrl },
      nextIdx: j + 1,
    };
  }
  return {
    token: { kind: 'link', label: cleanLabel, url: rawUrl },
    nextIdx: j + 1,
  };
}

export function tokenizeMarkdownLinksAndImages(input: string): MarkdownMediaToken[] {
  const tokens: MarkdownMediaToken[] = [];
  if (!input) return tokens;

  let textStart = 0;
  let i = 0;

  while (i < input.length) {
    if ((input[i] === '!' && input[i + 1] === '[') || input[i] === '[') {
      const parsed = tryParseLinkOrImageAt(input, i);
      if (parsed) {
        if (i > textStart) {
          tokens.push({ kind: 'text', text: input.slice(textStart, i) });
        }
        tokens.push({ ...parsed.token, raw: input.slice(i, parsed.nextIdx) } as MarkdownMediaToken);
        i = parsed.nextIdx;
        textStart = i;
        continue;
      }
    }
    i++;
  }

  if (textStart < input.length) {
    tokens.push({ kind: 'text', text: input.slice(textStart) });
  }
  return tokens;
}

export function formatUnsubscribeLinkSnippet(
  rawText: string | null | undefined,
  mode: 'visual' | 'html',
  defaultText = 'Click here to unsubscribe',
  small = false
): string {
  const trimmed = String(rawText || '').trim().slice(0, 80);
  const label = trimmed || defaultText;
  const link =
    mode === 'html'
      ? `<a href="{{unsubscribe_url}}">${escapeBasicHtmlEntities(label)}</a>`
      : `[${escapeMarkdownLinkLabel(label)}]({{unsubscribe_url}})`;
  return small ? `<span style="font-size:11px;color:${GREY}">${link}</span>` : link;
}

export function formatLinkSnippet(
  rawLabel: string,
  rawUrl: string,
  mode: 'visual' | 'html'
): string | null {
  const safeUrl = sanitizeUrl(rawUrl, { allowTemplateVars: true });
  if (!safeUrl) return null;
  const label = String(rawLabel || '').trim() || safeUrl;
  if (mode === 'html') {
    return `<a href="${escapeBasicHtmlEntities(safeUrl)}">${escapeBasicHtmlEntities(label)}</a>`;
  }
  return `[${escapeMarkdownLinkLabel(label)}](${safeUrl})`;
}

export function formatImageSnippet(
  rawAlt: string,
  rawUrl: string,
  mode: 'visual' | 'html',
  width?: number | null
): string | null {
  const safeUrl = sanitizeUrl(rawUrl, { allowTemplateVars: false });
  if (!safeUrl) return null;
  const alt = String(rawAlt || '').trim();
  if (!alt) return null;
  const cleanWidth =
    typeof width === 'number' && Number.isFinite(width) && width >= 16 && width <= 2000
      ? Math.round(width)
      : null;

  if (mode === 'html' || cleanWidth) {
    const widthAttr = cleanWidth ? ` width="${cleanWidth}"` : '';
    return `<img src="${escapeBasicHtmlEntities(safeUrl)}" alt="${escapeBasicHtmlEntities(alt)}"${widthAttr} />`;
  }
  return `![${escapeMarkdownLinkLabel(alt)}](${safeUrl})`;
}

/**
 * Convert stored campaign body HTML into clean, human-readable paragraphs
 * for Visual editing while preserving legacy/styled HTML as opaque tokens (never dropping tags).
 */
export function htmlToEditableText(html: string | null | undefined): string {
  if (!html) return '';
  let out = String(html).replace(/\r\n?/g, '\n');

  // 1. Convert ONLY simple plain <a href="...">inner</a> (strictly no extra attributes or nested HTML)
  out = out.replace(
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi,
    (full, attrsRaw: string, innerHtml: string) => {
      const attrs = attrsRaw.trim();
      const singleHrefMatch = attrs.match(/^href=(?:"([^"]*)"|'([^']*)')$/i);
      if (!singleHrefMatch || /<[^>]+>/.test(innerHtml)) {
        return full;
      }
      const rawAttrVal = singleHrefMatch[1] ?? singleHrefMatch[2] ?? '';
      const href = decodeBasicHtmlEntities(rawAttrVal.trim());
      if (
        /\s/.test(href) ||
        !sanitizeUrl(href, {
          allowTemplateVars: true,
          allowInternalUnsubscribePath: true,
          allowMailtoTel: true,
        })
      ) {
        return full;
      }
      const innerText = decodeBasicHtmlEntities(innerHtml).trim();
      const safeLabel = escapeMarkdownLinkLabel(innerText || href);
      return `[${safeLabel}](${href})`;
    }
  );

  // 2. Convert ONLY simple plain <img src="..." alt="..." /> (no width/style/class)
  out = out.replace(/<img\b([^>]*?)\s*\/?>/gi, (full, attrsRaw: string) => {
    const tokens = attrsRaw
      .trim()
      .match(/[a-zA-Z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*')/g);
    if (!tokens || tokens.length === 0 || tokens.length > 2) {
      return full;
    }
    const attrMap: Record<string, string> = {};
    for (const pair of tokens) {
      const eq = pair.indexOf('=');
      const k = pair.slice(0, eq).trim().toLowerCase();
      const v = pair.slice(eq + 1).trim().slice(1, -1);
      if (k !== 'src' && k !== 'alt') {
        return full;
      }
      attrMap[k] = decodeBasicHtmlEntities(v);
    }
    if (!attrMap.src || !sanitizeUrl(attrMap.src, { allowTemplateVars: false })) {
      return full;
    }
    return `![${escapeMarkdownLinkLabel(attrMap.alt || '')}](${attrMap.src})`;
  });

  // 3. Unwrap ONLY un-attributed <p>...</p> wrappers and <br /> breaks; keep block tags cleanly separated
  out = out
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/<p>([\s\S]*?)<\/p>\s*(?=<(?:ul|ol|table|blockquote|div)\b)/gi, (_full, inner: string) => `${inner.trim()}\n\n`)
    .replace(/<p>([\s\S]*?)<\/p>/gi, (_full, inner: string) => inner.trim());

  // Decode entities ONLY outside remaining opaque HTML tags
  return out
    .replace(/(<[^>]+>)|([^<]+)/g, (seg, tag: string | undefined, text: string | undefined) => {
      if (tag) return tag;
      return decodeBasicHtmlEntities(text || '');
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeTextOutsideSafeHtmlTokens(segment: string): string {
  // Preserve allowlisted legacy inline/block HTML tags verbatim; escape stray < / > / & outside them
  return segment.replace(
    /(<\/?([a-zA-Z][a-zA-Z0-9:_-]*)\b[^>]*>)|(<)|([^<]+)/g,
    (
      full,
      tag: string | undefined,
      tagName: string | undefined,
      loneLt: string | undefined,
      text: string | undefined
    ) => {
      if (tag && tagName && (SAFE_OPAQUE_TAG_NAME.test(tagName) || /^o:p$/i.test(tagName))) {
        return tag;
      }
      if (loneLt) return '&lt;';
      return escapeBasicHtmlEntities(tag || text || full);
    }
  );
}

function convertMarkdownAndTextLineToHtml(rawLine: string): string {
  const mediaTokens = tokenizeMarkdownLinksAndImages(rawLine);
  let out = '';

  for (const tok of mediaTokens) {
    if (tok.kind === 'text') {
      out += escapeTextOutsideSafeHtmlTokens(tok.text);
    } else if (tok.kind === 'image') {
      const safeSrc = sanitizeUrl(tok.url, { allowTemplateVars: false });
      if (safeSrc) {
        out += `<img src="${escapeBasicHtmlEntities(safeSrc)}" alt="${escapeBasicHtmlEntities(tok.alt)}" />`;
      } else {
        out += escapeBasicHtmlEntities(tok.alt);
      }
    } else {
      const safeHref = sanitizeUrl(tok.url, {
        allowTemplateVars: true,
        allowInternalUnsubscribePath: true,
        allowMailtoTel: true,
      });
      if (safeHref) {
        out += `<a href="${escapeBasicHtmlEntities(safeHref)}">${escapeBasicHtmlEntities(tok.label)}</a>`;
      } else {
        out += escapeBasicHtmlEntities(tok.label);
      }
    }
  }
  return out;
}

/**
 * Convert Visual text paragraphs (including Markdown links/images + opaque legacy HTML)
 * back into dispatch-ready HTML (<p> / <br /> / <a href="..."> / <img ... />).
 * Preserves legacy structured HTML blocks cleanly without corruption.
 */
export function editableTextToHtml(text: string | null | undefined): string {
  if (!text) return '';
  const normalized = String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/(\]\()([^\s)]+)(?=\))/g, (_m, open: string, url: string) => open + withWebScheme(url))
    .trim();
  if (!normalized) return '';

  const hasBlockHtml =
    /<\/?(?:table|thead|tbody|tfoot|tr|td|th|div|ul|ol|li|h[1-6]|blockquote)\b[^>]*>/i.test(
      normalized
    ) || /<p\b[^>]+>/i.test(normalized);

  if (hasBlockHtml) {
    return normalized
      .split(/\n{2,}/)
      .map((block) => {
        const trimmed = block.trim();
        if (!trimmed) return '';
        if (/^<(?:table|thead|tbody|tfoot|tr|td|th|div|ul|ol|h[1-6]|blockquote|p\b[^>]+)/i.test(trimmed)) {
          return trimmed.replace(/(<[^>]+>)|([^<]+)/g, (_m, tag, plain) => {
            if (tag) return tag;
            return tokenizeMarkdownLinksAndImages(plain || '')
              .map((tok) => {
                if (tok.kind === 'text') return tok.text;
                if (tok.kind === 'image') {
                  const safeSrc = sanitizeUrl(tok.url, { allowTemplateVars: false });
                  return safeSrc
                    ? `<img src="${escapeBasicHtmlEntities(safeSrc)}" alt="${escapeBasicHtmlEntities(tok.alt)}" />`
                    : escapeBasicHtmlEntities(tok.alt);
                }
                const safeHref = sanitizeUrl(tok.url, {
                  allowTemplateVars: true,
                  allowInternalUnsubscribePath: true,
                  allowMailtoTel: true,
                });
                return safeHref
                  ? `<a href="${escapeBasicHtmlEntities(safeHref)}">${escapeBasicHtmlEntities(tok.label)}</a>`
                  : escapeBasicHtmlEntities(tok.label);
              })
              .join('');
          });
        }
        return `<p>${trimmed.split('\n').map(convertMarkdownAndTextLineToHtml).join('<br />')}</p>`;
      })
      .filter(Boolean)
      .join('\n');
  }

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);

  return balanceParagraphs(paragraphs)
    .map((block) => {
      const renderedLines = block.split('\n').map(convertMarkdownAndTextLineToHtml).join('<br />');
      return `<p>${renderedLines}</p>`;
    })
    .join('\n');
}

export interface PreviewStyle {
  fontSize?: string;
  color?: string;
  fontWeight?: number;
  fontStyle?: 'italic';
  textDecoration?: 'underline';
}

export interface PreviewInlineSegment {
  kind: 'text' | 'unsub_link' | 'link' | 'image';
  text: string;
  url?: string;
  style?: PreviewStyle;
}

/**
 * The preview shows text, never markup, so size and emphasis are carried through the tag stripping
 * as hidden marks and put back on the pieces of text afterwards.
 */
function markStyles(html: string): string {
  return html.replace(/<(\/?)(span|strong|b|em|i|u)\b([^>]*)>/gi, (_full, closing: string, name: string, attrs: string) => {
    if (closing) return '\u0001-\u0001';
    const tag = name.toLowerCase();
    let code = tag === 'strong' || tag === 'b' ? 'b' : tag === 'em' || tag === 'i' ? 'i' : tag === 'u' ? 'u' : '';
    if (tag === 'span') {
      const css = parseStyle(attrs.match(/\sstyle\s*=\s*"([^"]*)"/i)?.[1] || '');
      const px = Number(css['font-size']?.match(/^(\d{1,2})px$/)?.[1] || 0);
      // shown relative to the preview's own text, as it will look next to the rest of the email
      code = [px ? `s:${(px / 14).toFixed(2)}em` : '', css.color?.toLowerCase() === GREY ? `c:${GREY}` : ''].filter(Boolean).join(';');
    }
    return `\u0001+${code}\u0001`;
  });
}

function styleOf(stack: string[]): PreviewStyle | undefined {
  const style: PreviewStyle = {};
  for (const code of stack.flatMap((c) => c.split(';'))) {
    if (code === 'b') style.fontWeight = 700;
    else if (code === 'i') style.fontStyle = 'italic';
    else if (code === 'u') style.textDecoration = 'underline';
    else if (code.startsWith('s:')) style.fontSize = code.slice(2);
    else if (code.startsWith('c:')) style.color = code.slice(2);
  }
  return Object.keys(style).length ? style : undefined;
}

function applyStyleMarks(lines: PreviewInlineSegment[][]): PreviewInlineSegment[][] {
  const stack: string[] = [];
  const out = lines.map((segments) => {
    const next: PreviewInlineSegment[] = [];
    const add = (segment: PreviewInlineSegment, style: PreviewStyle | undefined) => next.push(style ? { ...segment, style } : segment);
    for (const segment of segments) {
      // odd pieces are the marks
      const pieces = segment.text.split(/\u0001([+-][^\u0001]*)\u0001/);
      let label = '';
      let labelStyle: PreviewStyle | undefined;
      pieces.forEach((piece, i) => {
        if (i % 2) {
          if (piece[0] === '+') stack.push(piece.slice(1));
          else stack.pop();
        } else if (piece) {
          if (segment.kind === 'text') add({ ...segment, text: piece }, styleOf(stack));
          else {
            label += piece;
            labelStyle ??= styleOf(stack);
          }
        }
      });
      if (segment.kind !== 'text') add({ ...segment, text: label }, labelStyle);
    }
    return next;
  });
  return out.filter((segments) => segments.length > 0);
}

/**
 * The first option of {{RANDOM | a | b}} and {a|b}. Variables are set aside first, so double braces
 * (and the | before a fallback) are never read as single-brace spintax.
 */
function resolveSpintaxFirstOption(text: string): string {
  const held: string[] = [];
  let out = String(text || '').replace(/\{\{(?!\s*RANDOM\s*\|)[^{}]*\}\}/gi, (variable) => `\u0000${held.push(variable) - 1}\u0000`);
  const first = (_full: string, inner: string) => inner.split('|')[0].trim();
  for (let pass = 0; pass < 15; pass++) {
    const next = out
      .replace(/\{\{\s*RANDOM\s*\|([^{}]+?)\}\}/gi, first)
      .replace(/\{([^{}|]+\|[^{}]+)\}/g, first);
    if (next === out) break;
    out = next;
  }
  return out.replace(/\u0000(\d+)\u0000/g, (_full, i: string) => held[Number(i)]);
}

/** What the chosen inbox signs an email with, worked out the same way as at send time. */
export function previewSenderVars(sender: Parameters<typeof renderEmailTemplate>[2]): Record<string, string> {
  if (!sender) return {};
  const value = (key: string) => renderEmailTemplate(`{{${key}}}`, {}, sender);
  return {
    sender_name: value('sender_name'),
    sender_first_name: value('sender_first_name'),
    signature: htmlToEditableText(value('signature')).replace(/<[^>]+>/g, ''),
  };
}

function substituteVars(text: string, vars: Record<string, string>): string {
  return String(text || '').replace(/\{\{(?!\s*RANDOM\s*\|)([^{}]+)\}\}/gi, (full, innerExpr: string) => {
    const pipeIdx = innerExpr.indexOf('|');
    let rawKey = innerExpr.trim();
    let fallback = '';
    if (pipeIdx !== -1) {
      rawKey = innerExpr.slice(0, pipeIdx).trim();
      let rawFallback = innerExpr.slice(pipeIdx + 1).trim();
      if (rawFallback.startsWith('|')) rawFallback = rawFallback.slice(1).trim();
      fallback = rawFallback.replace(/^["'](.*)["']$/, '$1').trim();
    }
    const cleanKey = rawKey.replace(/^(?:custom_variables|custom_fields)\./i, '').trim();
    const resolved = vars[rawKey] ?? vars[cleanKey];
    if (resolved !== undefined && resolved !== '') return resolved;
    // an empty value given on purpose (an inbox with no name) stays empty, as it would when sent
    return fallback || (resolved === '' ? '' : full);
  });
}

function extractVisualTokensForPreview(htmlOrText: string): string {
  let out = String(htmlOrText || '');
  out = out.replace(
    /<a\b[^>]*href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
    (_full, _q, rawHref: string, innerHtml: string) => {
      const href = decodeBasicHtmlEntities(String(rawHref || '').trim());
      const label = decodeBasicHtmlEntities(innerHtml.replace(/<[^>]+>/g, '')).trim() || href;
      return `[${escapeMarkdownLinkLabel(label)}](${href})`;
    }
  );
  out = out.replace(/<img\b([^>]*)>/gi, (_full, attrs: string) => {
    const srcMatch = attrs.match(/\bsrc=(["'])(.*?)\1/i);
    const altMatch = attrs.match(/\balt=(["'])(.*?)\1/i);
    const src = srcMatch ? decodeBasicHtmlEntities(srcMatch[2].trim()) : '';
    const alt = altMatch ? decodeBasicHtmlEntities(altMatch[2].trim()) : 'Image';
    if (!src) return alt;
    return `![${escapeMarkdownLinkLabel(alt)}](${src})`;
  });
  return htmlToEditableText(out).replace(/<[^>]+>/g, '');
}

/**
 * Produces React-safe, non-clickable preview lines:
 * - Links -> underlined non-clickable spans (normalizes bare hostnames from vars; drops unsafe resolved hrefs to plain text)
 * - Images -> bordered placeholder badge showing alt text
 * - Never emits clickable hrefs or dangerouslySetInnerHTML
 */
export function renderPreviewLines(
  rawBody: string | null | undefined,
  overrides: Record<string, string> = {},
  opts: { plain?: boolean } = {}
): PreviewInlineSegment[][] {
  const written = fixAuthorSlips(rawBody || '');
  const source = opts.plain
    ? written.replace(/<img\b[^>]*>|!\[[^\]]*\]\([^)]*\)/gi, '').replace(/<\/?(?:span|strong|b|em|i|u|s)\b[^>]*>/gi, '')
    : written;
  const editable = extractVisualTokensForPreview(markStyles(source));
  if (!editable) return [];

  const vars: Record<string, string> = { ...SAMPLE_PREVIEW_VARS, ...overrides };
  const withoutSpintax = resolveSpintaxFirstOption(editable);

  const paragraphs = withoutSpintax
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const lines = paragraphs.map((para) => {
    const segments: PreviewInlineSegment[] = [];
    const mediaTokens = tokenizeMarkdownLinksAndImages(para);

    for (const tok of mediaTokens) {
      if (tok.kind === 'text') {
        const bareUnsubRe = /\{\{\s*(?:unsubscribe_url|unsubscribe_link|unsubscribe)\s*\}\}/gi;
        let last = 0;
        let m: RegExpExecArray | null;
        while ((m = bareUnsubRe.exec(tok.text)) !== null) {
          if (m.index > last) {
            segments.push({
              kind: 'text',
              text: substituteVars(tok.text.slice(last, m.index), vars),
            });
          }
          segments.push({
            kind: 'unsub_link',
            text: vars.unsubscribe_url,
          });
          last = m.index + m[0].length;
        }
        if (last < tok.text.length) {
          segments.push({
            kind: 'text',
            text: substituteVars(tok.text.slice(last), vars),
          });
        }
      } else if (tok.kind === 'image') {
        const resolvedAlt = substituteVars(tok.alt, vars) || 'Image';
        const hadVar = /\{\{/.test(tok.url);
        const resolvedSrcRaw = substituteVars(tok.url, vars);
        const resolvedSrc = hadVar ? normalizeVariableResolvedUrl(resolvedSrcRaw) : resolvedSrcRaw;
        const safeSrc = sanitizeUrl(resolvedSrc, { allowTemplateVars: false });
        if (safeSrc) {
          segments.push({
            kind: 'image',
            text: resolvedAlt,
            url: safeSrc,
          });
        } else {
          segments.push({ kind: 'text', text: resolvedAlt });
        }
      } else {
        const resolvedLabel = substituteVars(tok.label, vars);
        const rawHref = tok.url.trim();
        const isUnsubVar = /unsubscribe_url|unsubscribe_link|\/api\/email\/unsubscribe/i.test(rawHref);
        if (isUnsubVar) {
          segments.push({ kind: 'unsub_link', text: resolvedLabel });
        } else {
          const hadVar = /\{\{/.test(rawHref);
          const resolvedHrefRaw = substituteVars(rawHref, vars);
          const resolvedHref = hadVar ? normalizeVariableResolvedUrl(resolvedHrefRaw) : resolvedHrefRaw;
          const safeHref = sanitizeUrl(resolvedHref, {
            allowTemplateVars: false,
            allowInternalUnsubscribePath: true,
            allowMailtoTel: true,
          });
          if (safeHref) {
            segments.push({ kind: 'link', text: resolvedLabel, url: safeHref });
          } else {
            segments.push({ kind: 'text', text: resolvedLabel });
          }
        }
      }
    }

    return segments;
  });
  return applyStyleMarks(lines);
}

export function renderPreviewParagraphs(
  rawBody: string | null | undefined,
  overrides: Record<string, string> = {}
): string[] {
  return renderPreviewLines(rawBody, overrides).map((segs) =>
    segs.map((s) => s.text).join('')
  );
}

export function renderPlainTextEmailPreview(
  rawBody: string | null | undefined,
  unsubscribeUrl: string = SAMPLE_PREVIEW_VARS.unsubscribe_url,
  overrides: Record<string, string> = {}
): string {
  const rendered = renderSafeEmailTemplate({
    subjectTemplate: '',
    bodyTemplate: resolveSpintaxFirstOption(String(rawBody || '')),
    lead: { ...SAMPLE_PREVIEW_VARS, ...overrides },
    sender: SAMPLE_PREVIEW_VARS,
    unsubscribeUrl,
  });
  const flattened = flattenHtmlForPlainText(rendered.body)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeBasicHtmlEntities(flattened).replace(/\n{3,}/g, '\n\n').trim();
}
