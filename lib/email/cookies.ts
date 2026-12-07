import type { NextResponse } from 'next/server';

export const LEGACY_WORKSPACE_COOKIE_NAME = 'sp_workspace_id';
export const HOST_WORKSPACE_COOKIE_NAME = '__Host-sp_workspace_id';

/**
 * Host-only workspace cookie name:
 * - Production (`https://`): `__Host-sp_workspace_id` enforces `Secure`, `Path=/`, and zero `Domain=`,
 *   preventing sibling subdomains (e.g. `hr.scalepods.tech` or `scalepods.tech`) from overwriting or reading it.
 * - Local HTTP dev: `sp_workspace_id` (since browsers disallow `Secure` on plain HTTP except special cases).
 */
export function getWorkspaceCookieName(): string {
  return process.env.NODE_ENV === 'production'
    ? HOST_WORKSPACE_COOKIE_NAME
    : LEGACY_WORKSPACE_COOKIE_NAME;
}

export function getHostOnlyCookieOptions(maxAgeSeconds = 30 * 24 * 60 * 60) {
  return {
    path: '/',
    sameSite: 'lax' as const,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    maxAge: maxAgeSeconds,
    // Explicitly omit `domain` so the cookie stays strictly host-only.
  };
}

export function setWorkspaceCookie(
  res: NextResponse,
  workspaceId: string,
  maxAgeSeconds = 30 * 24 * 60 * 60
): NextResponse {
  res.cookies.set(
    getWorkspaceCookieName(),
    workspaceId,
    getHostOnlyCookieOptions(maxAgeSeconds)
  );
  return res;
}

export function clearWorkspaceCookie(res: NextResponse): NextResponse {
  const clearOpts = {
    path: '/',
    sameSite: 'lax' as const,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    maxAge: 0,
  };
  res.cookies.set(HOST_WORKSPACE_COOKIE_NAME, '', clearOpts);
  res.cookies.set(LEGACY_WORKSPACE_COOKIE_NAME, '', {
    ...clearOpts,
    secure: false,
  });
  return res;
}

export function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

export function readWorkspaceCookieFromHeader(cookieHeader: string | null): string | null {
  const active = parseCookieValue(cookieHeader, getWorkspaceCookieName());
  if (active) return active;
  if (getWorkspaceCookieName() !== LEGACY_WORKSPACE_COOKIE_NAME) {
    return parseCookieValue(cookieHeader, LEGACY_WORKSPACE_COOKIE_NAME);
  }
  return null;
}

export function readWorkspaceCookieFromStore(store: {
  get(name: string): { value: string } | undefined;
}): string | null {
  const active = store.get(getWorkspaceCookieName())?.value;
  if (active) return active;
  if (getWorkspaceCookieName() !== LEGACY_WORKSPACE_COOKIE_NAME) {
    return store.get(LEGACY_WORKSPACE_COOKIE_NAME)?.value || null;
  }
  return null;
}
