/**
 * Strict Open-Redirect defense for internal navigation paths.
 * Accepts ONLY single-slash relative local paths (`^\/(?!\/|\\)`), blocking
 * protocol-relative (`//evil.com`), backslash (`/\evil.com`), control chars,
 * and external URL schemes (`https:`, `javascript:`, `data:`).
 */
export function sanitizeLocalRedirectPath(raw: unknown, fallback = '/'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return fallback;
  if (!/^\/(?!\/|\\)/.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed, 'http://localhost');
    if (parsed.origin !== 'http://localhost') return fallback;
    if (/^\/[\\/]/.test(parsed.pathname)) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
