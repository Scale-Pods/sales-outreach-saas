import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { jwtVerify } from 'jose';
import { emailProxy } from '@/lib/email/proxy';

const JWT_SECRET = process.env.JWT_SECRET || 'your-fallback-secret-change-this';
const secret = new TextEncoder().encode(JWT_SECRET);

/** Pages and APIs of the email channel: guarded by lib/email/proxy.ts (Supabase session, CSRF, size caps). */
const EMAIL_PUBLIC_PAGES = ['/unsubscribe', '/invite/', '/auth/callback', '/privacy-center', '/help', '/contact', '/security', '/refund-policy'];
const isEmailPath = (p: string) =>
    p.startsWith('/api/email/') ||
    p === '/admin/email' ||
    p.startsWith('/admin/email/') ||
    EMAIL_PUBLIC_PAGES.some((x) => p === x || p.startsWith(x.endsWith('/') ? x : `${x}/`));

/** Supabase Auth session cookie (sb-<project>-auth-token[.n]) that the email channel needs. */
const hasSupabaseSession = (request: NextRequest) => request.cookies.getAll().some((c) => c.name.startsWith('sb-') && c.name.includes('auth-token'));

function toLogin(request: NextRequest) {
    const response = NextResponse.redirect(new URL('/', request.url));
    response.cookies.delete('auth_token');
    return response;
}

export async function proxy(request: NextRequest) {
    const { pathname } = request.nextUrl;

    if (isEmailPath(pathname)) return emailProxy(request);

    // Skip static files, images, favicon, etc.
    if (
        pathname.startsWith('/_next') ||
        pathname.startsWith('/api') ||
        pathname.startsWith('/favicon.ico') ||
        pathname.includes('.')
    ) {
        return NextResponse.next();
    }

    const token = request.cookies.get('auth_token')?.value;

    // Check if the user is attempting to access a dashboard route
    if (pathname.startsWith('/dashboard')) {
        // ALLOW PUBLIC ACCESS to specific chat links (bypassing auth)
        // Ensure it has a parameter after /chat/
        const isPublicChat = pathname.startsWith('/dashboard/whatsapp/chat/') && pathname.split('/').length > 4;

        if (isPublicChat) {
            // Allow them through without needing a valid auth token
            return NextResponse.next();
        }

        if (!token) {
            // Redirect to landing page to login
            return NextResponse.redirect(new URL('/', request.url));
        }

        try {
            // Verify JWT
            await jwtVerify(token, secret);
        } catch (error) {
            console.error('Invalid token, redirecting:', error);
            // Delete invalid cookie and redirect to login
            return toLogin(request);
        }

        // Every dashboard page needs the email (Supabase) session too: email pages, the plan badge and
        // billing read it. Missing (e.g. a login from before the merge) → open it for this signed-in user
        // and come back. Never sign the user out of the whole app.
        const emailSignIn = !!(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY);
        const triedRecently = request.cookies.get('sp_email_session_tried')?.value === '1';
        const isEmailPage = pathname === '/dashboard/email' || pathname.startsWith('/dashboard/email/');
        if (!hasSupabaseSession(request) && (isEmailPage || (emailSignIn && !triedRecently))) {
            const next = encodeURIComponent(pathname + request.nextUrl.search);
            return NextResponse.redirect(new URL(`/api/auth/email-session?next=${next}`, request.url));
        }
        if (isEmailPage || hasSupabaseSession(request)) return emailProxy(request); // refreshes the Supabase session cookies
        return NextResponse.next();
    }

    // If on landing page and already logged in, redirect to dashboard
    if (pathname === '/' && token) {
        try {
            await jwtVerify(token, secret);
            return NextResponse.redirect(new URL('/dashboard', request.url));
        } catch (error) {
            // Token invalid, stay on landing page
        }
    }

    return NextResponse.next();
}

export const config = {
    matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)', '/api/email/:path*'],
};
