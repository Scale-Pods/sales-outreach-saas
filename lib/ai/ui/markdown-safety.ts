/**
 * Pure Markdown URL Sanitizer, Safe AST Helpers & Support PII Redactor (PR 3)
 *
 * Used by `SafeAiMarkdown.tsx` and `ScalePodsAiDrawer.tsx` without any raw HTML injection.
 */

export interface SanitizedHrefResult {
  safe: boolean;
  kind: 'internal' | 'external' | 'help' | 'tab' | 'blocked';
  href: string;
  tabTarget?: string;
  reason?: string;
}

const ALLOWED_EMAIL_TABS = new Set([
  'fleet',
  'campaigns',
  'leads',
  'unibox',
  'crm',
  'reports',
  'agents',
  'ai-settings',
  'settings',
  'profile',
  'billing',
  'notifications',
  'team',
  'blocklist',
  'webhooks',
  'health',
  'activity',
  'audit',
  'security',
]);

const ALLOWED_DASHBOARD_EXACT_PATHS = new Set([
  '/dashboard',
  '/dashboard/billing',
  '/dashboard/copilot',
  '/dashboard/outreach',
  '/dashboard/credentials',
  '/dashboard/crm',
  '/dashboard/leads',
  '/dashboard/leads/discover',
  '/dashboard/settings',
  '/dashboard/support',
  '/dashboard/voice',
  '/dashboard/voice/campaigns',
  '/dashboard/voice/analytics',
  '/dashboard/voice/logs',
  '/dashboard/voice/setup',
  '/dashboard/email',
  '/dashboard/whatsapp',
  '/dashboard/whatsapp/analytics',
  '/dashboard/whatsapp/campaigns',
  '/dashboard/whatsapp/messages',
  '/dashboard/whatsapp/settings',
]);

/** The WhatsApp settings tabs a link may open. */
const ALLOWED_WHATSAPP_TABS = new Set(['#connection', '#templates', '#kb', '#ai', '#alerts']);

function stripControlAndWhitespace(val: string): string {
  return String(val || '').replace(/[\x00-\x20\x7f]/g, '').trim();
}

function decodeIteratively(raw: string): string | null {
  let current = raw;
  for (let i = 0; i < 4; i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      return null;
    }
  }
  return current;
}

/**
 * Strictly validates Markdown and navigation links before rendering.
 * Blocks `javascript:`, `data:`, `vbscript:`, `file:`, `//`, `/\`, `..`, and encoded bypasses.
 * Allows safe `/dashboard/...` internal paths, `/help/<slug>`, `/#<tab>`, and external `https://` links.
 */
export function sanitizeMarkdownHref(rawHref: string): SanitizedHrefResult {
  const cleanedRaw = stripControlAndWhitespace(rawHref);
  if (!cleanedRaw) {
    return { safe: false, kind: 'blocked', href: '', reason: 'empty_href' };
  }

  const decoded = decodeIteratively(cleanedRaw);
  if (!decoded) {
    return { safe: false, kind: 'blocked', href: '', reason: 'malformed_encoding' };
  }

  const decodedNoCtrl = stripControlAndWhitespace(decoded);
  const checkTargets = [cleanedRaw.toLowerCase(), decodedNoCtrl.toLowerCase()];

  for (const target of checkTargets) {
    if (
      target.startsWith('javascript:') ||
      target.startsWith('data:') ||
      target.startsWith('vbscript:') ||
      target.startsWith('file:') ||
      target.startsWith('//') ||
      target.includes('\\') ||
      target.includes('..') ||
      target.includes('%2f%2f') ||
      target.includes('%5c') ||
      target.includes('%2e%2e')
    ) {
      return { safe: false, kind: 'blocked', href: '', reason: 'unsafe_scheme_or_traversal' };
    }
  }

  // Legacy in-drawer tab links like `/#campaigns`
  if (cleanedRaw.startsWith('/#') && !cleanedRaw.includes('..') && !cleanedRaw.includes('/#//')) {
    const tab = cleanedRaw.slice(2).trim().toLowerCase();
    if (ALLOWED_EMAIL_TABS.has(tab)) {
      return { safe: true, kind: 'tab', href: cleanedRaw, tabTarget: tab };
    }
    return { safe: false, kind: 'blocked', href: '', reason: 'unknown_tab_hash' };
  }

  // Help article paths like `/help` or `/help/slug-name`
  if (cleanedRaw === '/help' || /^\/help\/[a-z0-9-]+$/i.test(cleanedRaw)) {
    return { safe: true, kind: 'help', href: cleanedRaw };
  }

  // Internal `/dashboard/...` paths
  if (cleanedRaw.startsWith('/')) {
    let parsed: URL;
    try {
      parsed = new URL(cleanedRaw, 'https://scalepods.local');
    } catch {
      return { safe: false, kind: 'blocked', href: '', reason: 'invalid_local_url' };
    }

    if (parsed.origin !== 'https://scalepods.local') {
      return { safe: false, kind: 'blocked', href: '', reason: 'origin_mismatch' };
    }

    const pathname =
      parsed.pathname !== '/' && parsed.pathname.endsWith('/')
        ? parsed.pathname.slice(0, -1)
        : parsed.pathname;

    if (!ALLOWED_DASHBOARD_EXACT_PATHS.has(pathname)) {
      return { safe: false, kind: 'blocked', href: '', reason: 'unlisted_internal_path' };
    }

    if (pathname === '/dashboard/email') {
      const tab = parsed.searchParams.get('tab');
      if (tab && !ALLOWED_EMAIL_TABS.has(tab.toLowerCase())) {
        return { safe: false, kind: 'blocked', href: '', reason: 'invalid_email_tab' };
      }
      const section = parsed.searchParams.get('section');
      if (section && !ALLOWED_EMAIL_TABS.has(section.toLowerCase())) {
        return { safe: false, kind: 'blocked', href: '', reason: 'invalid_email_section' };
      }
    }

    return {
      safe: true,
      kind: 'internal',
      href: `${pathname}${parsed.search}${
        pathname === '/dashboard/whatsapp/settings' && ALLOWED_WHATSAPP_TABS.has(parsed.hash) ? parsed.hash : ''
      }`,
    };
  }

  // External links: strictly HTTPS only
  try {
    const ext = new URL(cleanedRaw);
    if (ext.protocol !== 'https:' || !ext.hostname) {
      return { safe: false, kind: 'blocked', href: '', reason: 'non_https_external' };
    }
    return {
      safe: true,
      kind: 'external',
      href: ext.toString(),
    };
  } catch {
    return { safe: false, kind: 'blocked', href: '', reason: 'unparseable_href' };
  }
}

/**
 * Redacts common PII & credentials before customer-consented Support Ticket submission.
 */
export function redactSupportTranscript(raw: string): string {
  let out = String(raw || '');
  if (!out) return '';

  // 1. Bearer & JWT tokens
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED_TOKEN]');
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, '[REDACTED_JWT]');

  // 2. Provider API keys & secrets
  out = out.replace(
    /\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{10,}|sk_live_[A-Za-z0-9_-]{8,}|sk_test_[A-Za-z0-9_-]{8,}|pk_live_[A-Za-z0-9_-]{8,}|rzp_(?:live|test)_[A-Za-z0-9_-]{8,}|sbp_[A-Za-z0-9_-]{10,}|AIza[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g,
    '[REDACTED_KEY]'
  );

  // 3. Explicit credential key=value / JSON pairs
  out = out.replace(
    /((?:password|pass|secret|api_?key|access_?token|refresh_?token|client_?secret|smtp_pass|app_password)\s*[:=]\s*["']?)([^\s"',}\]]+)/gi,
    '$1[REDACTED_SECRET]'
  );

  // 4. Email addresses
  out = out.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    '[REDACTED_EMAIL]'
  );

  // 5. Phone numbers (international E.164 or formatted 10+ digit numbers, avoiding dates/IDs)
  out = out.replace(
    /(?<![\w-])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?![\w-])/g,
    '[REDACTED_PHONE]'
  );

  return out;
}
