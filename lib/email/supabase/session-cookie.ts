/**
 * How the Supabase session cookies (sb-<project>-auth-token*) are written, in one place.
 * Only the server reads them: page scripts cannot, and there is no browser-side session.
 * Anything the screens need from the session goes through an API route.
 */
export function sessionCookieOptions(options?: Record<string, any>) {
  const { domain: _omitDomain, ...safe } = options || {};
  return {
    ...safe,
    path: (safe.path as string) || '/',
    sameSite: (safe.sameSite as 'lax' | 'strict' | 'none') || 'lax',
    secure: process.env.NODE_ENV === 'production' ? true : (safe.secure as boolean | undefined),
    httpOnly: true,
  };
}
