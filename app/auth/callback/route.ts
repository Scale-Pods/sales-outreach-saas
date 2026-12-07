import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { getAppOrigin } from '@/lib/email/app-url';
import { setWorkspaceCookie } from '@/lib/email/cookies';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { sanitizeLocalRedirectPath } from '@/lib/email/url-safety';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const origin = getAppOrigin(request);
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get('code');
  const oauthError = searchParams.get('error');
  const oauthErrorDesc = searchParams.get('error_description');
  const safeReturnTo = sanitizeLocalRedirectPath(searchParams.get('returnTo'), '/');

  if (oauthError) {
    const msg = oauthErrorDesc || oauthError || 'Google sign-in was cancelled or denied.';
    return NextResponse.redirect(
      new URL(
        `/dashboard/email?error=${encodeURIComponent(msg)}&returnTo=${encodeURIComponent(safeReturnTo)}`,
        origin
      )
    );
  }

  if (!code) {
    return NextResponse.redirect(
      new URL(
        `/dashboard/email?error=${encodeURIComponent('Missing authorization code from Google sign-in.')}&returnTo=${encodeURIComponent(safeReturnTo)}`,
        origin
      )
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return NextResponse.redirect(
      new URL('/dashboard/email?error=Authentication+service+not+configured', origin)
    );
  }

  const pendingCookies: Array<{
    name: string;
    value: string;
    options?: Record<string, any>;
  }> = [];

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const item of cookiesToSet) {
          pendingCookies.push(item);
        }
      },
    },
  });

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) {
    console.error('[auth/callback] exchangeCodeForSession failed:', error?.message);
    return NextResponse.redirect(
      new URL(
        `/dashboard/email?error=${encodeURIComponent('Could not complete Google sign-in. Please try again.')}&returnTo=${encodeURIComponent(safeReturnTo)}`,
        origin
      )
    );
  }

  const response = NextResponse.redirect(new URL(safeReturnTo, origin));
  const isProd = process.env.NODE_ENV === 'production';

  for (const { name, value, options } of pendingCookies) {
    const { domain: _omitDomain, ...safeOptions } = options || {};
    response.cookies.set(name, value, {
      ...safeOptions,
      path: safeOptions?.path || '/',
      sameSite: (safeOptions?.sameSite as 'lax' | 'strict' | 'none') || 'lax',
      secure: isProd ? true : safeOptions?.secure,
    });
  }

  try {
    const workspace = await getActiveWorkspace(supabase, data.user, request);
    setWorkspaceCookie(response, workspace.id);
  } catch (wsErr: any) {
    console.warn('[auth/callback] Workspace bootstrap deferred to context API:', wsErr?.message);
  }

  return response;
}
