import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { setWorkspaceCookie } from '@/lib/email/cookies';
import { sanitizeLocalRedirectPath } from '@/lib/email/url-safety';
import { appSessionCookie } from '@/lib/platform/app-session';
import { linkAuthSession } from '@/lib/auth/sessions';
import { checkAdmission } from '@/lib/platform/domain-admission';
import { acceptedTerms, rememberBrowserCookieChoice, saveConsents } from '@/lib/platform/consent';
import { CONSENT_COOKIE } from '@/lib/analytics/shared';
import { auth, ensureWorkspace } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Applies the company-domain rules to a Google sign-in. Signs out and says why when refused. */
async function validateUserDomainAccess(supabase: SupabaseClient, origin: string): Promise<{ user: User } | { denied: NextResponse }> {
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user?.email) return { denied: deny(origin, 'signin_failed') };
  const access = await checkAdmission(user.email, user.id);
  if (access.allowed) return { user };
  await supabase.auth.signOut();
  return { denied: deny(origin, access.code === 'BLOCKED_CONSUMER' ? 'domain_restricted' : 'domain_limit_reached') };
}

const deny = (origin: string, error: string) => NextResponse.redirect(new URL(`/auth?error=${error}${error === 'no_account' ? '&mode=signup' : ''}`, origin));

/** Supabase creates the account on any first Google visit; true when this visit is the one that did. */
const justCreatedByGoogle = (user: User) =>
  user.app_metadata?.provider === 'google' && !user.app_metadata?.consents && Date.now() - Date.parse(user.created_at) < 10 * 60_000;

/** The host the visitor is on: the cookies set here are only sent back to that host. */
function visitorOrigin(request: NextRequest) {
  const host = request.headers.get('x-forwarded-host')?.split(',')[0].trim() || request.headers.get('host');
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() || request.nextUrl.protocol.replace(':', '');
  return host ? `${proto}://${host}` : request.nextUrl.origin;
}

export async function GET(request: NextRequest) {
  const origin = visitorOrigin(request);
  const params = request.nextUrl.searchParams;
  const code = params.get('code');
  const returnTo = sanitizeLocalRedirectPath(params.get('returnTo'), '/dashboard');

  // The database refused to create the account (webmail address, or the company is full)
  if (params.get('error')) return deny(origin, /database error/i.test(params.get('error_description') || '') ? 'signup_blocked' : 'cancelled');
  if (!code) return deny(origin, 'signin_failed');

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabaseKey) return deny(origin, 'signin_failed');

  const pending: Array<{ name: string; value: string; options?: Record<string, any> }> = [];
  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: { getAll: () => request.cookies.getAll(), setAll: (list) => void pending.push(...list) },
  });

  try {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error('[auth/callback] exchangeCodeForSession failed:', error.message);
      return deny(origin, 'signin_failed');
    }
    // "Sign in" never opens a new account: remove what Google sign-in just created and send them to sign up
    if (params.get('intent') !== 'signup') {
      const { data } = await supabase.auth.getUser();
      if (data.user && justCreatedByGoogle(data.user)) {
        await supabase.auth.signOut();
        await auth.deleteUser(data.user.id); // its empty workspace goes with it
        return deny(origin, 'no_account');
      }
    }
    const result = await validateUserDomainAccess(supabase, origin);
    if ('denied' in result) return result.denied;

    const user = result.user;
    const email = user.email!.toLowerCase();
    const meta = user.user_metadata || {};
    const name = String(meta.name || meta.full_name || email.split('@')[0]);
    const workspaceId = await ensureWorkspace(user.id, `${name}'s workspace`);
    // the Google button says that continuing accepts the Terms; marketing stays off until they turn it on
    if (!user.app_metadata?.consents) {
      await saveConsents(user.id, { ...acceptedTerms('google'), marketing: false }).catch((e) => console.error('[auth/callback] consent:', e.message));
    }
    // first visit of a brand-new account: start the voice guide, as password sign-ups do
    if (!meta.voice_guide && Date.now() - Date.parse(user.created_at) < 10 * 60_000) {
      await auth.patchMetadata(user.id, { name, voice_guide: { status: 'active', stepId: 'welcome' } }).catch(() => undefined);
    }

    const response = NextResponse.redirect(new URL(returnTo === '/' ? '/dashboard' : returnTo, origin));
    for (const { name: cookie, value, options } of pending) {
      const { domain: _omit, ...rest } = options || {};
      response.cookies.set(cookie, value, { ...rest, path: rest.path || '/', sameSite: (rest.sameSite as 'lax') || 'lax', secure: process.env.NODE_ENV === 'production' ? true : rest.secure });
    }
    const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || request.headers.get('x-real-ip');
    const session = await appSessionCookie({ userId: user.id, email, name, workspaceId, remember: params.get('remember') === '1', userAgent: request.headers.get('user-agent'), ip });
    const { data: opened } = await supabase.auth.getSession();
    await linkAuthSession(session.sid, opened.session?.access_token);
    await rememberBrowserCookieChoice(user.id, request.cookies.get(CONSENT_COOKIE)?.value);
    response.cookies.set(session.name, session.value, session.options);
    setWorkspaceCookie(response, workspaceId);
    return response;
  } catch (e) {
    console.error('[auth/callback]', (e as Error).message);
    return deny(origin, 'signin_failed');
  }
}
