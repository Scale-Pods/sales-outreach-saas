/**
 * Pure conversion helpers for the Campaign Body Editor.
 * Keeps Visual mode free of raw <p>/<br> HTML tags while preserving
 * links (including custom-text {{unsubscribe_url}} links) and valid HTML on save.
 */

import {
  FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT,
  FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX,
  flattenHtmlAnchorsToPlainText,
  hasUnsubscribeLink,
} from './unsubscribe';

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
  website: 'acme.io',
  sender_first_name: 'Sam',
  sender_name: 'Sam Taylor',
  signature: 'Best,\nSam Taylor',
  unsubscribe_url: 'https://sales.scalepods.tech/api/email/unsubscribe?token=preview',
};

function decodeBasicHtmlEntities(input: string): string {
  return input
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

function isSafeLinkHref(href: string): boolean {
  const clean = String(href || '').trim();
  if (!clean) return false;
  if (/^\{\{\s*(?:unsubscribe_url|unsubscribe_link|unsubscribe)\s*\}\}$/i.test(clean)) {
    return true;
  }
  if (/^\/(?!\/)/.test(clean)) return true;
  if (/^(https?:\/\/|mailto:)/i.test(clean)) return true;
  return false;
}

/**
 * Format an unsubscribe link safely for Visual markdown or HTML mode.
 */
export function formatUnsubscribeLinkSnippet(
  rawText: string | null | undefined,
  mode: 'visual' | 'html',
  defaultText = 'Click here to unsubscribe'
): string {
  const trimmed = String(rawText || '').trim().slice(0, 80);
  const label = trimmed || defaultText;
  if (mode === 'html') {
    return `<a href="{{unsubscribe_url}}">${escapeBasicHtmlEntities(label)}</a>`;
  }
  return `[${escapeMarkdownLinkLabel(label)}]({{unsubscribe_url}})`;
}

/**
 * Convert stored campaign body HTML into clean, human-readable paragraphs
 * for Visual editing (preserving anchors as Markdown [Label](url)).
 */
export function htmlToEditableText(html: string | null | undefined): string {
  if (!html) return '';
  const normalized = String(html).replace(/\r\n?/g, '\n');

  // Preserve anchors as [label](href) before stripping tags
  const withLinks = normalized.replace(
    /<a\b[^>]*href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
    (_full, _q, rawHref: string, innerHtml: string) => {
      const href = decodeBasicHtmlEntities(String(rawHref || '').trim());
      const innerText = decodeBasicHtmlEntities(innerHtml.replace(/<[^>]+>/g, '')).trim();
      const safeLabel = escapeMarkdownLinkLabel(innerText || href);
      return `[${safeLabel}](${href})`;
    }
  );

  const withBreaks = withLinks
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|blockquote)>\s*<(p|div|h[1-6]|blockquote)[^>]*>/gi, '\n\n')
    .replace(/<\/(p|div|h[1-6]|blockquote)>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '');

  return decodeBasicHtmlEntities(withBreaks)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Convert clean Visual text paragraphs (including Markdown [Label](url) links)
 * back into dispatch-ready HTML (<p> / <br /> / <a href="...">).
 * Preserves already-structured HTML if edited directly in HTML Source mode.
 */
export function editableTextToHtml(text: string | null | undefined): string {
  if (!text) return '';
  const normalized = String(text).replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';

  // Preserve explicit HTML structure when the user writes in HTML Source mode.
  if (/<\/?(p|div|table|ul|ol|li|h[1-6]|blockquote)\b[^>]*>/i.test(normalized)) {
    return normalized;
  }

  const convertInlineLine = (rawLine: string): string => {
    const mdLinkPattern = /\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)/g;
    let out = '';
    let lastIdx = 0;
    let match: RegExpExecArray | null;

    while ((match = mdLinkPattern.exec(rawLine)) !== null) {
      out += escapeBasicHtmlEntities(rawLine.slice(lastIdx, match.index));
      const label = unescapeMarkdownLinkLabel(match[1]);
      const href = match[2].trim();
      if (isSafeLinkHref(href)) {
        out += `<a href="${escapeBasicHtmlEntities(href)}">${escapeBasicHtmlEntities(label)}</a>`;
      } else {
        out += escapeBasicHtmlEntities(label);
      }
      lastIdx = match.index + match[0].length;
    }
    out += escapeBasicHtmlEntities(rawLine.slice(lastIdx));
    return out;
  };

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);

  return paragraphs
    .map((block) => {
      const renderedLines = block.split('\n').map(convertInlineLine).join('<br />');
      return `<p>${renderedLines}</p>`;
    })
    .join('\n');
}

export interface PreviewInlineSegment {
  kind: 'text' | 'unsub_link' | 'link';
  text: string;
}

function resolveSpintaxFirstOption(text: string): string {
  return text.replace(/\{([^{}]+)\}/g, (full, inner: string) => {
    if (!inner.includes('|')) return full;
    const firstOption = inner.split('|')[0];
    return firstOption ?? '';
  });
}

function substituteVars(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (full, key: string) => {
    return vars[key] ?? full;
  });
}

/**
 * Produces non-clickable React-safe preview lines with underlined link spans
 * (never emits clickable hrefs or dangerouslySetInnerHTML).
 */
export function renderPreviewLines(
  rawBody: string | null | undefined,
  overrides: Record<string, string> = {}
): PreviewInlineSegment[][] {
  const editable = htmlToEditableText(rawBody);
  if (!editable) return [];

  const vars: Record<string, string> = { ...SAMPLE_PREVIEW_VARS, ...overrides };
  const withoutSpintax = resolveSpintaxFirstOption(editable);

  const paragraphs = withoutSpintax
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  return paragraphs.map((para) => {
    const segments: PreviewInlineSegment[] = [];
    const linkOrVarPattern =
      /(\[(?:\\.|[^\]\\])*\]\([^)\s]+\)|\{\{\s*(?:unsubscribe_url|unsubscribe_link|unsubscribe)\s*\}\})/gi;
    let lastIdx = 0;
    let match: RegExpExecArray | null;

    while ((match = linkOrVarPattern.exec(para)) !== null) {
      if (match.index > lastIdx) {
        segments.push({
          kind: 'text',
          text: substituteVars(para.slice(lastIdx, match.index), vars),
        });
      }

      const token = match[0];
      const mdMatch = token.match(/^\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)$/);
      if (mdMatch) {
        const label = substituteVars(unescapeMarkdownLinkLabel(mdMatch[1]), vars);
        const href = mdMatch[2].trim();
        const isUnsub = /unsubscribe_url|unsubscribe_link|\/api\/email\/unsubscribe/i.test(href);
        segments.push({
          kind: isUnsub ? 'unsub_link' : 'link',
          text: label,
        });
      } else {
        segments.push({
          kind: 'unsub_link',
          text: vars.unsubscribe_url,
        });
      }

      lastIdx = match.index + token.length;
    }

    if (lastIdx < para.length) {
      segments.push({
        kind: 'text',
        text: substituteVars(para.slice(lastIdx), vars),
      });
    }

    return segments;
  });
}

/**
 * Legacy string-array helper (preserves plain text preview without links/tags).
 */
export function renderPreviewParagraphs(
  rawBody: string | null | undefined,
  overrides: Record<string, string> = {}
): string[] {
  return renderPreviewLines(rawBody, overrides).map((segs) =>
    segs.map((s) => s.text).join('')
  );
}

/**
 * Renders the plain-text email equivalent matching live dispatch plain-text flattening.
 */
export function renderPlainTextEmailPreview(
  rawBody: string | null | undefined,
  unsubscribeUrl: string = SAMPLE_PREVIEW_VARS.unsubscribe_url
): string {
  const vars: Record<string, string> = { ...SAMPLE_PREVIEW_VARS, unsubscribe_url: unsubscribeUrl };
  const resolved = substituteVars(resolveSpintaxFirstOption(String(rawBody || '')), vars);
  const flattened = flattenHtmlAnchorsToPlainText(resolved)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeBasicHtmlEntities(flattened).replace(/\n{3,}/g, '\n\n').trim();
}
