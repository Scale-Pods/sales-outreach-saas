/**
 * Strict Open-Redirect defense and deep-link workspace authorization helpers.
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

export type DeepLinkWorkspaceDecision =
  | { action: 'ready'; workspaceId: string }
  | { action: 'switch'; targetWorkspaceId: string }
  | { action: 'no_access'; requestedWorkspaceId: string };

/**
 * Pure decision helper for `?workspace=<id>` deep links:
 * - No explicit workspace or already active -> 'ready'
 * - Member of requested workspace -> 'switch'
 * - Not a member of requested workspace -> 'no_access'
 */
export function resolveDeepLinkWorkspaceDecision(params: {
  requestedWorkspaceId: string | null | undefined;
  activeWorkspaceId: string | null | undefined;
  memberWorkspaces: Array<{ id: string }>;
}): DeepLinkWorkspaceDecision {
  const reqId = String(params.requestedWorkspaceId || '').trim();
  const activeId = String(params.activeWorkspaceId || '').trim();
  if (!reqId || reqId === activeId) {
    return { action: 'ready', workspaceId: activeId };
  }
  const hasMembership = params.memberWorkspaces.some((w) => w.id === reqId);
  if (hasMembership) {
    return { action: 'switch', targetWorkspaceId: reqId };
  }
  return { action: 'no_access', requestedWorkspaceId: reqId };
}
