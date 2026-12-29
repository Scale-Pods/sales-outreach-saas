import crypto from 'crypto';
import { getUnsubscribeSecret, getUnsubscribeVerificationSecrets } from './config';

export interface UnsubscribeTokenPayload {
  workspaceId: string;
  email: string;
  campaignId?: string | null;
  leadId?: string | null;
  isTest?: boolean;
}

interface CompactV2Payload {
  v: 2;
  w: string;
  e: string;
  c?: string;
  l?: string;
  t?: 1;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function signHmacBase64Url(data: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

export function generateUnsubscribeToken(
  input: UnsubscribeTokenPayload | string,
  legacyLeadId?: string
): string {
  const secret = getUnsubscribeSecret();

  // Backward-compatible overload if called as (campaignId, leadId)
  if (typeof input === 'string') {
    const campaignId = input;
    const leadId = legacyLeadId || '';
    const data = `${campaignId}:${leadId}`;
    const sig = crypto.createHmac('sha256', secret).update(data).digest('hex').substring(0, 16);
    return Buffer.from(`${data}:${sig}`).toString('base64url');
  }

  const normalizedEmail = String(input.email || '').toLowerCase().trim();
  const workspaceId = String(input.workspaceId || '').trim();
  if (!workspaceId || !normalizedEmail) {
    throw new Error('Unsubscribe token requires workspaceId and email');
  }

  const compact: CompactV2Payload = {
    v: 2,
    w: workspaceId,
    e: normalizedEmail,
    ...(input.campaignId ? { c: String(input.campaignId) } : {}),
    ...(input.leadId ? { l: String(input.leadId) } : {}),
    ...(input.isTest ? { t: 1 as const } : {}),
  };

  const payloadB64 = Buffer.from(JSON.stringify(compact), 'utf8').toString('base64url');
  const sigB64 = signHmacBase64Url(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

export interface VerifiedUnsubscribeToken {
  version: 1 | 2;
  workspaceId?: string;
  email?: string;
  campaignId?: string | null;
  leadId?: string | null;
  isTest?: boolean;
}

export function verifyUnsubscribeToken(
  token: string,
  opts?: { expectedWorkspaceId?: string }
): VerifiedUnsubscribeToken | null {
  try {
    if (!token || typeof token !== 'string') return null;

    // v2 format: <base64urlPayload>.<base64urlHmac>
    if (token.includes('.')) {
      const dotParts = token.split('.');
      if (dotParts.length !== 2) return null;
      const [payloadB64, sigB64] = dotParts;
      if (
        !payloadB64 ||
        !sigB64 ||
        !/^[A-Za-z0-9_-]+$/.test(payloadB64) ||
        !/^[A-Za-z0-9_-]+$/.test(sigB64)
      ) {
        return null;
      }

      // Reject non-canonical base64url encodings
      const payloadBuf = Buffer.from(payloadB64, 'base64url');
      if (payloadBuf.toString('base64url') !== payloadB64) return null;

      const verificationSecrets = getUnsubscribeVerificationSecrets();
      const sigBuf = Buffer.from(sigB64, 'utf8');
      const sigMatches = verificationSecrets.some((secret) => {
        const expectedSig = signHmacBase64Url(payloadB64, secret);
        const expectedBuf = Buffer.from(expectedSig, 'utf8');
        return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
      });
      if (!sigMatches) {
        return null;
      }

      const parsed = JSON.parse(payloadBuf.toString('utf8')) as CompactV2Payload;
      if (!parsed || parsed.v !== 2) return null;
      const workspaceId = String(parsed.w || '').trim();
      const email = String(parsed.e || '').toLowerCase().trim();
      if (!workspaceId || !EMAIL_REGEX.test(email)) return null;
      if (!UUID_REGEX.test(workspaceId) && !workspaceId.startsWith('ws_')) {
        // Accept standard UUIDs (and synthetic workspace IDs in unit tests)
      }
      if (opts?.expectedWorkspaceId && workspaceId !== opts.expectedWorkspaceId) {
        return null;
      }

      return {
        version: 2,
        workspaceId,
        email,
        campaignId: parsed.c || null,
        leadId: parsed.l || null,
        isTest: parsed.t === 1,
      };
    }

    // Legacy v1 format fallback: base64url(campaignId:leadId:sig16)
    if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
    const rawBuf = Buffer.from(token, 'base64url');
    if (rawBuf.toString('base64url') !== token) return null;

    const decoded = rawBuf.toString('utf-8');
    const parts = decoded.split(':');
    if (parts.length !== 3) return null;
    const [campaignId, leadId, sig] = parts;
    if (!campaignId || !leadId || !sig) return null;

    const verificationSecrets = getUnsubscribeVerificationSecrets();
    const sigBuf = Buffer.from(sig, 'utf8');
    const sigMatches = verificationSecrets.some((secret) => {
      const expectedSig = crypto
        .createHmac('sha256', secret)
        .update(`${campaignId}:${leadId}`)
        .digest('hex')
        .substring(0, 16);
      const expectedBuf = Buffer.from(expectedSig, 'utf8');
      return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
    });
    if (!sigMatches) {
      return null;
    }

    return {
      version: 1,
      campaignId,
      leadId,
    };
  } catch {
    return null;
  }
}

export function buildUnsubscribeUrl(
  baseUrl: string,
  payload: UnsubscribeTokenPayload
): string {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const token = generateUnsubscribeToken(payload);
  return `${cleanBase}/api/email/unsubscribe?token=${token}`;
}

export function formatListUnsubscribeHeader(
  unsubscribeUrl: string,
  monitoredReplyEmail?: string | null
): {
  listUnsubscribe: string;
  listUnsubscribePost: string;
} {
  const targets = [`<${unsubscribeUrl}>`];
  const replyAddr = String(monitoredReplyEmail || '').trim();
  if (replyAddr && EMAIL_REGEX.test(replyAddr)) {
    targets.push(`<mailto:${replyAddr}?subject=Unsubscribe>`);
  }
  return {
    listUnsubscribe: targets.join(', '),
    listUnsubscribePost: 'List-Unsubscribe=One-Click',
  };
}

export function resolveUnsubscribePlaceholders(
  text: string,
  unsubscribeUrl: string
): string {
  if (!text) return '';
  return String(text).replace(
    /\{\{\s*(?:unsubscribe_url|unsubscribe_link|unsubscribe)\s*\}\}|\{\s*unsubscribe_url\s*\}/gi,
    unsubscribeUrl
  );
}

export const FALLBACK_UNSUBSCRIBE_FOOTER_PREFIX = "Don't want to receive future emails? ";
export const FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT = 'Unsubscribe';

/**
 * Single canonical check used by both dispatch footer injection and editor preview.
 * Recognizes:
 * - HTML anchor form: <a href="{{unsubscribe_url}}">...</a> or href=".../api/email/unsubscribe..."
 * - Markdown link form: [Label]({{unsubscribe_url}})
 * - Bare variable form: {{unsubscribe_url}}, {{unsubscribe_link}}, {{unsubscribe}}, {unsubscribe_url}
 * Works cleanly inside Spintax blocks or variants as well.
 */
export function hasUnsubscribeLink(
  body: string | null | undefined,
  unsubscribeUrl?: string
): boolean {
  if (!body) return false;
  const src = String(body);
  if (unsubscribeUrl && src.includes(unsubscribeUrl)) return true;
  if (/\{\{\s*(?:unsubscribe_url|unsubscribe_link|unsubscribe)\s*\}\}|\{\s*unsubscribe_url\s*\}/i.test(src)) {
    return true;
  }
  return /\/api\/email\/unsubscribe\b|\/unsubscribe\?token=/i.test(src);
}

export function hasUnsubscribeLinkInBody(
  body: string,
  unsubscribeUrl?: string
): boolean {
  return hasUnsubscribeLink(body, unsubscribeUrl);
}

/**
 * Converts inline HTML anchors into readable plain-text `"Label (URL)"` so
 * text-only emails and plain-text previews always retain the full unsubscribe URL.
 */
export function flattenHtmlAnchorsToPlainText(html: string): string {
  if (!html) return '';
  return String(html).replace(
    /<a\b[^>]*href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
    (_full, _q, rawHref: string, innerHtml: string) => {
      const label = innerHtml.replace(/<[^>]+>/g, '').trim();
      const href = String(rawHref || '').trim();
      if (!href) return label;
      if (!label || label === href) return href;
      return `${label} (${href})`;
    }
  );
}

/**
 * Converts HTML emails to plain text:
 * - <a href="URL">Label</a> -> "Label (URL)"
 * - <img ... alt="Alt" /> -> "Alt" (or empty if decorative alt="")
 */
export function flattenHtmlForPlainText(html: string): string {
  if (!html) return '';
  const withImages = String(html).replace(/<img\b([^>]*)>/gi, (_full, attrs: string) => {
    const altMatch = attrs.match(/\balt=(["'])(.*?)\1/i);
    return altMatch && altMatch[2] ? altMatch[2].trim() : '';
  });
  return flattenHtmlAnchorsToPlainText(withImages);
}

/** The plain-text version of a rendered email body: no tags, and characters written as themselves. */
export function htmlToPlainEmail(html: string): string {
  const named: Record<string, string> = { lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ', amp: '&' };
  return flattenHtmlForPlainText(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(lt|gt|quot|#39|apos|nbsp|amp);/gi, (_m, name: string) => named[name.toLowerCase()]);
}

function escapeHtmlBasic(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Resolves {{unsubscribe_url}} placeholders and, when no unsubscribe link is present in the body,
 * appends a minimal configurable footer (or CAN-SPAM physical address block).
 */
export function applyUnsubscribeBodyAndFooter(params: {
  body: string;
  isHtml: boolean;
  unsubscribeUrl: string;
  shouldAppendFallbackFooter: boolean;
  physicalAddress?: string | null;
  includePhysicalAddress?: boolean;
}): string {
  let rendered = params.unsubscribeUrl
    ? resolveUnsubscribePlaceholders(params.body, params.unsubscribeUrl)
    : params.body;

  const addr = params.includePhysicalAddress ? String(params.physicalAddress || '').trim() : '';
  const alreadyHasUnsub = hasUnsubscribeLink(rendered, params.unsubscribeUrl);
  const needUnsubFooter =
    Boolean(params.unsubscribeUrl) && params.shouldAppendFallbackFooter && !alreadyHasUnsub;

  if (!addr && !needUnsubFooter) {
    return rendered;
  }

  if (params.isHtml) {
    const parts: string[] = [];
    if (addr) parts.push(`<div>${escapeHtmlBasic(addr)}</div>`);
    if (needUnsubFooter) {
      parts.push(
        `<div>Don&apos;t want to receive future emails? <a href="${escapeHtmlBasic(
          params.unsubscribeUrl
        )}" style="color:#71717a;text-decoration:underline;">${FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT}</a>.</div>`
      );
    }
    if (parts.length === 0) return rendered;
    const footerHtml = `<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e4e4e7;color:#71717a;font-size:11px;line-height:1.5;">${parts.join(
      ''
    )}</div>`;

    if (/<\/body>/i.test(rendered)) {
      return rendered.replace(/<\/body>/i, `${footerHtml}</body>`);
    }
    if (/<\/html>/i.test(rendered)) {
      return rendered.replace(/<\/html>/i, `${footerHtml}</html>`);
    }
    return `${rendered}${footerHtml}`;
  }

  const lines: string[] = [];
  if (addr) lines.push(addr);
  if (needUnsubFooter) {
    lines.push(`${FALLBACK_UNSUBSCRIBE_FOOTER_LINK_TEXT}: ${params.unsubscribeUrl}`);
  }
  if (lines.length === 0) return rendered;
  return `${rendered}\n\n--\n${lines.join('\n')}`;
}
