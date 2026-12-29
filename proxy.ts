import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { jwtVerify } from 'jose';
import { applySecurityHeaders, emailProxy, nonceCsp } from '@/lib/email/proxy';
import { getJwtSecretKey } from '@/lib/auth/jwt-secret';
import { isSignedOutToken } from '@/lib/auth/sessions';


/** Pages and APIs of the email channel: guarded by lib/email/proxy.ts (Supabase session, CSRF, size caps). */
const EMAIL_PUBLIC_PAGES = [
    '/terms',
    '/privacy',
    '/refund-policy',
    '/contact',
    '/security',
    '/privacy-center',
    '/help',
    '/unsubscribe',
    '/invite/',
    '/auth/callback',
];
const isEmailPath = (p: string) =>
    p.startsWith('/api/email/') ||
    p === '/admin/email' ||
    p.startsWith('/admin/email/') ||
    EMAIL_PUBLIC_PAGES.some((x) => p === x || p.startsWith(x.endsWith('/') ? x : `${x}/`));

/** Developer portal pages (not the voice ones) read the email sign-in for the authenticator step. */
const isPortalPage = (p: string) =>
    (p === '/admin' || p.startsWith('/admin/')) &&
    !['/admin/voice', '/admin/maqsam', '/admin/dialnexa'].some((x) => p === x || p.startsWith(`${x}/`));

/** Supabase Auth session cookie (sb-<project>-auth-token[.n]) that the email channel needs. */
const hasSupabaseSession = (request: NextRequest) => request.cookies.getAll().some((c) => c.name.startsWith('sb-') && c.name.includes('auth-token'));

/**
 * Developer accounts (PLATFORM_ADMIN_EMAILS, same list as lib/admin/server.ts) are portal-only: they use /admin
 * and only see the customer app while inside a client's workspace ("Enter workspace" → viewingAs in the token).
 */
const isDeveloper = (email: unknown) =>
    typeof email === 'string' &&
    (process.env.PLATFORM_ADMIN_EMAILS || 'info@scalepods.co')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
        .includes(email.toLowerCase());

function toLogin(request: NextRequest, nextPath?: string) {
    const target = nextPath ? `/?next=${encodeURIComponent(nextPath)}` : '/';
    const response = NextResponse.redirect(new URL(target, request.url));
    response.cookies.delete('auth_token');
    return applySecurityHeaders(response, request.nextUrl.pathname);
}

/** The developer portal's heatmap shows a page in a frame; only a signed-in developer asking for that gets it. */
async function isHeatmapPreview(request: NextRequest) {
    if (request.nextUrl.searchParams.get('sp_heatmap') !== '1') return false;
    const token = request.cookies.get('auth_token')?.value;
    if (!token) return false;
    try {
        return isDeveloper((await jwtVerify(token, getJwtSecretKey())).payload.email);
    } catch {
        return false;
    }
}

/** Carries on to the page with the request's headers, which hold this load's script code. */
const pass = (request: NextRequest) => NextResponse.next({ request: { headers: request.headers } });

/** Sends the browser the same policy the page was built with. */
function withPageCode(request: NextRequest, response: NextResponse) {
    const policy = request.headers.get('content-security-policy');
    if (policy && response.headers.has('Content-Security-Policy')) response.headers.set('Content-Security-Policy', policy);
    return response;
}

/**
 * Where people sign in or see their own data. These pages are built per request, so scripts written into
 * them can be required to carry a code made for that one load. The public information pages are prebuilt
 * and can't be.
 */
const PER_REQUEST_PAGES = ['/auth', '/reset-password', '/invite', '/dashboard', '/admin'];
const isPerRequestPage = (p: string) => p === '/' || PER_REQUEST_PAGES.some((x) => p === x || p.startsWith(`${x}/`));

/** This device was signed out elsewhere: carry on as a visitor and drop its cookies. */
async function signedOut(request: NextRequest) {
    const gone = request.cookies.getAll().map((c) => c.name).filter((n) => n === 'auth_token' || n.startsWith('sb-'));
    gone.forEach((n) => request.cookies.delete(n));
    const response = withPageCode(request, await route(request, false));
    gone.forEach((n) => response.cookies.delete(n));
    return response;
}

export async function proxy(request: NextRequest) {
    // Next reads the code from the request's policy header, so one sent by the visitor must never count
    request.headers.delete('content-security-policy');
    request.headers.delete('content-security-policy-report-only');
    const nonce = isPerRequestPage(request.nextUrl.pathname) ? Buffer.from(crypto.randomUUID()).toString('base64') : null;
    if (nonce) request.headers.set('content-security-policy', nonceCsp(nonce));

    if (await isSignedOutToken(request.cookies.get('auth_token')?.value)) return signedOut(request);
    const preview = await isHeatmapPreview(request);
    const response = withPageCode(request, await route(request, preview));
    if (preview) {
        // same site only: other sites still cannot frame anything
        response.headers.set('X-Frame-Options', 'SAMEORIGIN');
        const csp = response.headers.get('Content-Security-Policy');
        if (csp) response.headers.set('Content-Security-Policy', csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
    }
    return response;
}

async function route(request: NextRequest, preview: boolean) {
    const { pathname } = request.nextUrl;

    if (isEmailPath(pathname)) return emailProxy(request);
    if (isPortalPage(pathname) && hasSupabaseSession(request)) return emailProxy(request); // keeps that sign-in refreshed

    // Skip static files, images, favicon, etc.
    if (
        pathname.startsWith('/_next') ||
        pathname.startsWith('/api') ||
        pathname.startsWith('/favicon.ico') ||
        pathname.includes('.')
    ) {
        return pass(request);
    }

    const token = request.cookies.get('auth_token')?.value;

    // Check if the user is attempting to access a dashboard route
    if (pathname.startsWith('/dashboard')) {
        // ALLOW PUBLIC ACCESS to specific chat links (bypassing auth)
        // Ensure it has a parameter after /chat/
        const isPublicChat = pathname.startsWith('/dashboard/whatsapp/chat/') && pathname.split('/').length > 4;

        if (isPublicChat) {
            // Allow them through without needing a valid auth token
            return applySecurityHeaders(pass(request), pathname);
        }

        if (!token) {
            // Redirect to landing page to login while preserving intended destination (?next=...)
            const next = pathname + request.nextUrl.search;
            return applySecurityHeaders(
                NextResponse.redirect(new URL(`/?next=${encodeURIComponent(next)}`, request.url)),
                pathname
            );
        }

        try {
            // Verify JWT
            const { payload } = await jwtVerify(token, getJwtSecretKey());
            if (isDeveloper(payload.email) && typeof payload.viewingAs !== 'string') {
                return applySecurityHeaders(NextResponse.redirect(new URL('/admin', request.url)), pathname);
            }
        } catch (error) {
            console.error('Invalid token, redirecting:', error);
            // Delete invalid cookie and redirect to login
            return toLogin(request, pathname + request.nextUrl.search);
        }

        // Every dashboard page needs the email (Supabase) session too: email pages, the plan badge and
        // billing read it. Missing (e.g. a login from before the merge) → open it for this signed-in user
        // and come back. Never sign the user out of the whole app.
        const emailSignIn = !!(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY);
        const triedRecently = request.cookies.get('sp_email_session_tried')?.value === '1';
        // the CRM and the AI copilot read through the email session too, as they did when they sat under /dashboard/email
        const isEmailPage = pathname === '/dashboard/email' || pathname.startsWith('/dashboard/email/') || pathname === '/dashboard/crm' || pathname === '/dashboard/copilot';
        // Only page loads are sent to re-open the e-mail session: a POST (server actions such as sign-out,
        // form submits) can't follow that redirect and would fail with 405.
        const isPageLoad = (request.method === 'GET' || request.method === 'HEAD') && !request.headers.get('next-action');
        if (isPageLoad && !hasSupabaseSession(request) && (isEmailPage || (emailSignIn && !triedRecently))) {
            const next = encodeURIComponent(pathname + request.nextUrl.search);
            return applySecurityHeaders(
                NextResponse.redirect(new URL(`/api/auth/email-session?next=${next}`, request.url)),
                pathname
            );
        }
        if (isEmailPage || hasSupabaseSession(request)) return emailProxy(request); // refreshes the Supabase session cookies
        return applySecurityHeaders(pass(request), pathname);
    }

    // If on landing page and already logged in, honor safe ?next= / ?returnTo= (fallback /dashboard)
    if (pathname === '/' && token && !preview) {
        try {
            const { payload } = await jwtVerify(token, getJwtSecretKey());
            const home = isDeveloper(payload.email) && typeof payload.viewingAs !== 'string' ? '/admin' : '/dashboard';
            const rawNext =
                request.nextUrl.searchParams.get('next') ||
                request.nextUrl.searchParams.get('returnTo') ||
                home;
            const safeNext =
                rawNext.startsWith('/') && !rawNext.startsWith('//') && !rawNext.startsWith('/\\')
                    ? rawNext
                    : home;
            return applySecurityHeaders(NextResponse.redirect(new URL(safeNext, request.url)), pathname);
        } catch (error) {
            // Token invalid, stay on landing page
        }
    }

    return applySecurityHeaders(pass(request), pathname);
}

export const config = {
    matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)', '/api/email/:path*'],
};
