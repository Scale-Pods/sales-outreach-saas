import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { sanitizeLocalRedirectPath } from '@/lib/email/url-safety';

const IS_PROD = process.env.NODE_ENV === 'production';

function getAllowedRequestOrigins(request: NextRequest): Set<string> {
  const origins = new Set<string>();
  if (request.nextUrl.origin && request.nextUrl.origin !== 'null') {
    origins.add(request.nextUrl.origin);
  }
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host')?.trim();
  if (host) {
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const proto =
      forwardedProto ||
      (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
    try {
      origins.add(new URL(`${proto}://${host}`).origin);
    } catch {}
  }
  const envCandidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_PUBLIC_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
    'https://sales.scalepods.tech',
  ];
  for (const raw of envCandidates) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      origins.add(new URL(withProto).origin);
    } catch {}
  }
  return origins;
}

function getSupabaseOrigins(): { https: string; wss: string } {
  const raw = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  try {
    const u = new URL(raw);
    return { https: u.origin, wss: `wss://${u.host}` };
  } catch {
    return {
      https: 'https://jmnubeunijhfkjbfpnfa.supabase.co',
      wss: 'wss://jmnubeunijhfkjbfpnfa.supabase.co',
    };
  }
}

const SUPABASE_ORIGINS = getSupabaseOrigins();

const browserCsp = (inlineScripts: string) => [
  "default-src 'self'",
  `script-src 'self' ${inlineScripts}${IS_PROD ? '' : " 'unsafe-eval'"} https://checkout.razorpay.com https://cdn.razorpay.com https://connect.facebook.net`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  `img-src 'self' data: blob: ${SUPABASE_ORIGINS.https} https://cdn.razorpay.com https://user-images.githubusercontent.com`,
  "font-src 'self' data: https://fonts.gstatic.com",
  // voice samples come from each provider's CDN (ElevenLabs on Google Storage, MiniMax, Cartesia…), so any https audio may play
  `media-src 'self' blob: https:`,
  "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://www.facebook.com https://web.facebook.com https://business.facebook.com",
  `connect-src 'self' ${SUPABASE_ORIGINS.https} ${SUPABASE_ORIGINS.wss} https://api.razorpay.com https://lumberjack.razorpay.com https://cdn.razorpay.com https://graph.facebook.com https://www.facebook.com https://connect.facebook.net`,
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const BROWSER_CSP = browserCsp("'unsafe-inline'");

/** The app attaches its button handlers from code, so handlers written into HTML never need to run. */
const NO_INLINE_HANDLERS = "script-src-attr 'none'";

/** For pages built per request: the only scripts written into the page that run are the ones carrying `nonce`. */
export const nonceCsp = (nonce: string) => `${browserCsp(`'nonce-${nonce}'`)}; ${NO_INLINE_HANDLERS}`;

const STRICT_API_CSP = "default-src 'none'; frame-ancestors 'none'";

export function applySecurityHeaders(res: NextResponse, pathname: string): NextResponse {
  res.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.headers.set('X-Permitted-Cross-Domain-Policies', 'none');
  res.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(self), geolocation=(), payment=(self "https://checkout.razorpay.com")'
  );
  const isApiRoute = pathname.startsWith('/api/');
  const isHtmlInvoiceEndpoint = /^\/api\/email\/razorpay\/invoices\/[^/]+\/download$/.test(pathname);
  const isHtmlUnsubscribeEndpoint =
    pathname === '/api/email/unsubscribe' ||
    pathname === '/api/email/notifications/verify' ||
    pathname === '/api/email/notifications/unsubscribe';
  const isMediaStreamEndpoint = pathname.startsWith('/api/voice/recordings/');
  if (isApiRoute && !isHtmlInvoiceEndpoint && !isHtmlUnsubscribeEndpoint && !isMediaStreamEndpoint) {
    res.headers.set('Content-Security-Policy', STRICT_API_CSP);
  } else {
    // the printable invoice page has one such button
    res.headers.set('Content-Security-Policy', isHtmlInvoiceEndpoint ? BROWSER_CSP : `${BROWSER_CSP}; ${NO_INLINE_HANDLERS}`);
  }
  const isAdminRoute =
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname.startsWith('/api/email/admin/') ||
    pathname === '/dashboard/admin' ||
    pathname.startsWith('/dashboard/admin/') ||
    pathname.startsWith('/api/admin/');
  if (isApiRoute || isAdminRoute) {
    res.headers.set('Cache-Control', 'private, no-cache, no-store, max-age=0, must-revalidate');
  }
  if (isAdminRoute) {
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return res;
}

const INTERNAL_AUTH_HEADERS = ['x-sp-auth-uid', 'x-sp-auth-email', 'x-sp-auth-exp', 'x-sp-auth-sig'];

async function signVerifiedUserHeaders(
  reqHeaders: Headers,
  userId: string,
  userEmail: string | undefined,
  secret: string
): Promise<void> {
  const exp = String(Date.now() + 5000);
  const email = userEmail || '';
  const payload = `${userId}:${email}:${exp}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  const sigHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  reqHeaders.set('x-sp-auth-uid', userId);
  reqHeaders.set('x-sp-auth-email', email);
  reqHeaders.set('x-sp-auth-exp', exp);
  reqHeaders.set('x-sp-auth-sig', sigHex);
}

/**
 * Email channel request guard (was the email app middleware.ts), called from the root proxy.ts for
 * /api/email/*, /admin/email/* and the email public pages: Supabase session refresh, CSRF and
 * body-size guards, and short-lived signed user headers for the email API routes.
 */
export async function emailProxy(request: NextRequest) {
  const forwardedHeaders = new Headers(request.headers);
  for (const h of INTERNAL_AUTH_HEADERS) {
    forwardedHeaders.delete(h);
  }

  let supabaseResponse = NextResponse.next({
    request: { headers: forwardedHeaders },
  });

  const pathname = request.nextUrl.pathname;

  const isEmailOrAiApi =
    pathname.startsWith('/api/email/') || pathname.startsWith('/api/ai-agent/');
  // Enforce strict pre-parse body size caps on API mutating requests (returns 413 Payload Too Large)
  if (isEmailOrAiApi && ['POST', 'PUT', 'PATCH'].includes(request.method)) {
    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      const isSupportMediaUpload =
        (pathname.startsWith('/api/email/support/tickets/') || pathname.startsWith('/api/email/admin/tickets/')) &&
        pathname.endsWith('/upload');
      const isBulkOrUploadRoute =
        pathname === '/api/email/leads' ||
        pathname === '/api/email/leads/parse-file' ||
        pathname === '/api/email/leads/import-sheet' ||
        pathname.endsWith('/leads') ||
        pathname === '/api/email/ai-agent/upload' ||
        pathname === '/api/email/profile/avatar' ||
        pathname.endsWith('/knowledge');
      const maxAllowedBytes = isSupportMediaUpload
        ? 26 * 1024 * 1024
        : isBulkOrUploadRoute
        ? 4 * 1024 * 1024
        : 256 * 1024;
      if (Number.isFinite(contentLength) && contentLength > maxAllowedBytes) {
        return applySecurityHeaders(
          NextResponse.json(
            {
              success: false,
              code: 'PAYLOAD_TOO_LARGE',
              error: `Request body exceeds maximum allowed size (${Math.round(maxAllowedBytes / 1024)} KB).`,
            },
            { status: 413 }
          ),
          pathname
        );
      }
    }
  }

  // Strict same-origin CSRF guard against sibling subdomains & cross-origin browser requests
  const isCsrfExemptApi =
    pathname === '/api/email/razorpay/webhook' ||
    pathname.startsWith('/api/email/cron/') ||
    pathname.startsWith('/api/email/unsubscribe') ||
    pathname === '/api/email/notifications/verify' ||
    pathname === '/api/email/notifications/unsubscribe' ||
    pathname.startsWith('/api/email/t/') ||
    pathname === '/api/email/campaigns/dispatch' ||
    pathname === '/api/email/sync/replies';

  if (
    (pathname.startsWith('/api/email/') ||
      pathname.startsWith('/api/ai-agent/') ||
      pathname === '/admin' ||
      pathname.startsWith('/admin/')) &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) &&
    !isCsrfExemptApi
  ) {
    const secFetchSite = (request.headers.get('sec-fetch-site') || '').trim().toLowerCase();
    if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      return applySecurityHeaders(
        NextResponse.json(
          {
            success: false,
            error: 'Cross-origin request blocked',
            code: 'CSRF_ORIGIN_MISMATCH',
          },
          { status: 403 }
        ),
        pathname
      );
    }

    const originHeader = request.headers.get('origin')?.trim();
    if (originHeader) {
      let normalizedOrigin: string | null = null;
      try {
        normalizedOrigin = new URL(originHeader).origin;
      } catch {
        normalizedOrigin = null;
      }
      const allowedOrigins = getAllowedRequestOrigins(request);
      if (!normalizedOrigin || !allowedOrigins.has(normalizedOrigin)) {
        return applySecurityHeaders(
          NextResponse.json(
            {
              success: false,
              error: 'Cross-origin request blocked',
              code: 'CSRF_ORIGIN_MISMATCH',
            },
            { status: 403 }
          ),
          pathname
        );
      }
    }
  }

  // Allow public routes (cron & dispatch/sync enforce their own CRON_SECRET Bearer check)
  const isPublicRoute =
    pathname === '/' ||
    pathname === '/auth/callback' ||
    pathname.startsWith('/auth/callback/') ||
    pathname === '/terms' ||
    pathname === '/privacy' ||
    pathname === '/refund-policy' ||
    pathname === '/contact' ||
    pathname === '/security' ||
    pathname === '/privacy-center' ||
    pathname === '/help' ||
    pathname.startsWith('/help/') ||
    pathname.startsWith('/invite/') ||
    pathname === '/api/email/health' ||
    (pathname === '/api/email/workspace/team/accept' && request.method === 'GET') ||
    pathname === '/api/email/privacy/request' ||
    pathname.startsWith('/api/email/auth') ||
    pathname === '/unsubscribe' ||
    pathname.startsWith('/unsubscribe/') ||
    pathname === '/notifications/verify' ||
    pathname === '/notifications/unsubscribe' ||
    pathname.startsWith('/api/email/unsubscribe') ||
    pathname === '/api/email/notifications/verify' ||
    pathname === '/api/email/notifications/unsubscribe' ||
    pathname.startsWith('/api/email/t/') || // Public email open pixel & click redirect endpoints
    pathname.startsWith('/api/email/cron/') || // Protected by constant-time CRON_SECRET Bearer check
    pathname === '/api/email/razorpay/webhook' || // Protected by constant-time X-Razorpay-Signature HMAC
    pathname === '/api/email/campaigns/dispatch' || // Has internal CRON_SECRET & Bearer auth validation
    pathname === '/api/email/sync/replies' || // Has internal CRON_SECRET & Bearer auth validation
    pathname.startsWith('/_next') ||
    pathname.startsWith('/brand/') ||
    pathname.includes('.');

  // Skip external Supabase GoTrue calls completely on server-to-server, cron, webhook,
  // tracking, unsubscribe, and static/public paths so non-Supabase tokens (e.g. CRON_SECRET)
  // never trigger 403 Token is malformed warnings in Supabase Auth logs.
  const isAuthBypassPublic =
    pathname === '/terms' ||
    pathname === '/privacy' ||
    pathname === '/refund-policy' ||
    pathname === '/contact' ||
    pathname === '/security' ||
    pathname === '/privacy-center' ||
    pathname === '/help' ||
    pathname.startsWith('/help/') ||
    pathname === '/api/email/health' ||
    pathname.startsWith('/api/email/t/') ||
    pathname.startsWith('/api/email/cron/') ||
    pathname === '/api/email/razorpay/webhook' ||
    pathname === '/api/email/campaigns/dispatch' ||
    pathname === '/api/email/sync/replies' ||
    pathname.startsWith('/unsubscribe') ||
    pathname === '/notifications/verify' ||
    pathname === '/notifications/unsubscribe' ||
    pathname.startsWith('/api/email/unsubscribe') ||
    pathname === '/api/email/notifications/verify' ||
    pathname === '/api/email/notifications/unsubscribe' ||
    pathname === '/api/email/privacy/request' ||
    pathname === '/auth/callback' ||
    pathname.startsWith('/auth/callback/') ||
    pathname.startsWith('/api/email/auth/callback') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/brand/');

  if (isAuthBypassPublic) {
    return applySecurityHeaders(supabaseResponse, pathname);
  }

  const authHeader = request.headers.get('authorization') || '';
  let token: string | undefined;
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.substring(7).trim();
  }

  const hasSbAuthCookie = request.cookies
    .getAll()
    .some((c) => c.name.startsWith('sb-'));

  // Skip Supabase client creation completely on API requests with no auth cookie or Bearer token
  if ((pathname.startsWith('/api/email/') || pathname.startsWith('/api/ai-agent/')) && !token && !hasSbAuthCookie) {
    if (!isPublicRoute) {
      return applySecurityHeaders(
        NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
        pathname
      );
    }
    return applySecurityHeaders(supabaseResponse, pathname);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    // email sign-in is not configured (SUPABASE_PUBLISHABLE_KEY missing): explain instead of a broken page
    if ((pathname === '/dashboard/email' || pathname.startsWith('/dashboard/email/'))) {
      return applySecurityHeaders(NextResponse.redirect(new URL('/dashboard/email-setup?reason=key', request.url)), pathname);
    }
    return applySecurityHeaders(supabaseResponse, pathname);
  }

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        const serializedCookies = request.cookies.toString();
        if (serializedCookies) {
          forwardedHeaders.set('cookie', serializedCookies);
        }
        supabaseResponse = NextResponse.next({
          request: { headers: forwardedHeaders },
        });
        cookiesToSet.forEach(({ name, value, options }) => {
          const { domain: _omitDomain, ...safeOptions } = options || {};
          supabaseResponse.cookies.set(name, value, {
            ...safeOptions,
            path: safeOptions?.path || '/',
            sameSite: (safeOptions?.sameSite as 'lax' | 'strict' | 'none') || 'lax',
            secure: process.env.NODE_ENV === 'production' ? true : safeOptions?.secure,
          });
        });
      },
    },
    global: token
      ? {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      : undefined,
  });

  let user: { id: string; email?: string } | null = null;
  if (token) {
    try {
      const { data: claimsData } = await supabase.auth.getClaims(token);
      const claims = claimsData?.claims as Record<string, any> | undefined;
      if (typeof claims?.sub === 'string' && claims.sub) {
        user = {
          id: claims.sub,
          email: typeof claims.email === 'string' ? claims.email : undefined,
        };
      }
    } catch (_) {}
  } else if (hasSbAuthCookie) {
    try {
      const { data: claimsData } = await supabase.auth.getClaims();
      const claims = claimsData?.claims as Record<string, any> | undefined;
      if (typeof claims?.sub === 'string' && claims.sub) {
        user = {
          id: claims.sub,
          email: typeof claims.email === 'string' ? claims.email : undefined,
        };
      }
    } catch (_) {}

    // Only hit GoTrue if cookie JWT claims failed (e.g. expired access token needing refresh)
    if (!user) {
      try {
        const {
          data: { user: refreshedUser },
        } = await supabase.auth.getUser();
        if (refreshedUser) {
          user = { id: refreshedUser.id, email: refreshedUser.email };
        }
      } catch (_) {}
    }
  }

  // If user is not authenticated and trying to access private page or private API
  if (!user && !isPublicRoute) {
    if (pathname.startsWith('/api/email/') || pathname.startsWith('/api/ai-agent/')) {
      return applySecurityHeaders(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }), pathname);
    }
    // Admin routes: if signed into voice app (auth_token), bridge Supabase session once; otherwise bounce to /?next=...
    const nextUrl = encodeURIComponent(pathname + request.nextUrl.search);
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      const hasAuthToken = Boolean(request.cookies.get('auth_token')?.value);
      const triedRecently = request.cookies.get('sp_email_session_tried')?.value === '1';
      if (hasAuthToken && !triedRecently) {
        return applySecurityHeaders(
          NextResponse.redirect(new URL(`/api/auth/email-session?next=${nextUrl}`, request.url)),
          pathname
        );
      }
      if (!hasAuthToken) {
        return applySecurityHeaders(
          NextResponse.redirect(new URL(`/?next=${nextUrl}`, request.url)),
          pathname
        );
      }
      return applySecurityHeaders(supabaseResponse, pathname);
    }
    // dashboard email pages: the user is signed in to the app, so re-open the email session for them
    if (pathname === '/dashboard/email' || pathname.startsWith('/dashboard/email/')) {
      const hasAuthToken = Boolean(request.cookies.get('auth_token')?.value);
      if (!hasAuthToken) {
        return applySecurityHeaders(
          NextResponse.redirect(new URL(`/?next=${nextUrl}`, request.url)),
          pathname
        );
      }
      return applySecurityHeaders(
        NextResponse.redirect(new URL(`/api/auth/email-session?next=${nextUrl}`, request.url)),
        pathname
      );
    }
    // other dashboard pages (voice, billing, …) work without the email session: let them through
    // (bouncing to "/" would send a signed-in user straight back to /dashboard in a loop)
    if (pathname.startsWith('/dashboard')) {
      return applySecurityHeaders(supabaseResponse, pathname);
    }
    const url = request.nextUrl.clone();
    url.pathname = '/';
    return applySecurityHeaders(NextResponse.redirect(url), pathname);
  }

  // If user is authenticated and visits /, honor safe local next/returnTo (e.g. /admin)
  if (user && pathname === '/') {
    const safeTarget = sanitizeLocalRedirectPath(
      request.nextUrl.searchParams.get('next') || request.nextUrl.searchParams.get('returnTo'),
      '/dashboard'
    );
    const redirectUrl = new URL(safeTarget, request.nextUrl.origin);
    return applySecurityHeaders(NextResponse.redirect(redirectUrl), pathname);
  }

  // Forward short-lived HMAC-verified user identity on API routes so getSessionUser avoids duplicate GoTrue WAN hops
  const hmacSecret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (user && (pathname.startsWith('/api/email/') || pathname.startsWith('/api/ai-agent/')) && hmacSecret) {
    await signVerifiedUserHeaders(forwardedHeaders, user.id, user.email, hmacSecret);
    const updatedRes = NextResponse.next({
      request: { headers: forwardedHeaders },
    });
    for (const c of supabaseResponse.cookies.getAll()) {
      updatedRes.cookies.set(c);
    }
    supabaseResponse = updatedRes;
  }

  return applySecurityHeaders(supabaseResponse, pathname);
}

