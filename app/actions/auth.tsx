'use server';

import crypto from 'crypto';
import { cookies, headers } from 'next/headers';
import { SupabaseError, auth, ensureWorkspace, supabaseConfigured } from '@/lib/supabase/admin';
import { emailSignInConfigured, endSupabaseSession, serverClient, startSupabaseSession } from '@/lib/platform/supabase-session';
import { appSessionCookie } from '@/lib/platform/app-session';
import { endAllSessions } from '@/lib/auth/sessions';
import { endThisDevice } from '@/lib/auth/current-session';
import { canDeliverLinks, readLink, sendLink, signLink } from '@/lib/platform/auth-mail';
import { checkAdmission } from '@/lib/platform/domain-admission';
import { acceptedTerms, rememberBrowserCookieChoice, saveConsents } from '@/lib/platform/consent';
import { CONSENT_COOKIE } from '@/lib/analytics/shared';
import { checkPersistentRateLimit } from '@/lib/email/rate-limit';
import { getAppOrigin } from '@/lib/email/app-url';
import { sanitizeLocalRedirectPath } from '@/lib/email/url-safety';
import { MAX, nameProblem, tooLong } from '@/lib/validation/limits';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOO_MANY = 'Too many attempts. Please wait a few minutes and try again.';

function hashTokenNonce(nonce: string): string {
    return crypto.createHash('sha256').update(String(nonce || ''), 'utf8').digest('hex');
}

function constantTimeHexMatch(a: unknown, b: unknown): boolean {
    if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
    } catch {
        return false;
    }
}

/** Durable Postgres-backed (with memory fallback) rate limiter keyed by BOTH visitor IP and target email. */
async function allowed(namespace: string, limit: number, minutes: number, email = '') {
    const h = await headers();
    const rawIp = (h.get('x-forwarded-for') || '').split(',')[0].trim() || h.get('x-real-ip') || 'local';
    const ipHash = crypto.createHash('sha256').update(rawIp).digest('hex').slice(0, 16);
    const keys = [`ip:${ipHash}`, ...(email ? [`to:${email.trim().toLowerCase()}`] : [])];
    const results = await Promise.all(
        keys.map((who) =>
            checkPersistentRateLimit({
                namespace: `auth-${namespace}`,
                limit,
                windowMs: minutes * 60_000,
                userId: who,
            })
        )
    );
    return results.every((r) => r.allowed);
}

async function startSession(p: { userId: string; email: string; name: string; workspaceId?: string; remember?: boolean }) {
    const h = await headers();
    const ip = (h.get('x-forwarded-for') || '').split(',')[0].trim() || h.get('x-real-ip');
    const c = await appSessionCookie({ ...p, userAgent: h.get('user-agent'), ip });
    (await cookies()).set(c.name, c.value, c.options);
    return c.sid;
}

const isDuplicate = (e: unknown) => e instanceof SupabaseError && (e.status === 422 || /already|registered|exists/i.test(e.message));

// emailed links use the configured address in production (a forged Host header can't redirect them);
// locally they follow the dev server you are on
async function linkOrigin() {
    const h = await headers();
    const host = h.get('host');
    return process.env.NODE_ENV !== 'production' && host ? `http://${host}` : getAppOrigin({ headers: h });
}

async function sendVerification(userId: string, email: string) {
    const nonce = crypto.randomUUID();
    await auth.patchMetadata(userId, { email_verify_hash: hashTokenNonce(nonce) });
    const token = await signLink('verify-email', { sub: userId, email, nonce }, '24h');
    const url = `${await linkOrigin()}/auth/verify?token=${encodeURIComponent(token)}`;
    return sendLink(email, 'Confirm your ScalePods email', {
        heading: 'Confirm your email address',
        intro: 'Thanks for signing up. Confirm that this address is yours to finish creating your ScalePods account.',
        button: 'Confirm my email',
        url,
        note: 'This link works for 24 hours. If you did not sign up, you can safely ignore this email.',
    });
}

/** A one-time link to choose the password. Only whoever reads this mailbox can use it. */
async function sendPasswordLink(userId: string, email: string, mail: { subject: string; heading: string; intro: string; note: string }) {
    const nonce = crypto.randomUUID();
    await auth.patchMetadata(userId, { pw_reset: hashTokenNonce(nonce) });
    const token = await signLink('password-reset', { sub: userId, email, nonce }, '30m');
    const url = `${await linkOrigin()}/reset-password?token=${encodeURIComponent(token)}`;
    return sendLink(email, mail.subject, { heading: mail.heading, intro: mail.intro, button: 'Choose a new password', url, note: mail.note });
}

export async function login(prevState: any, formData: FormData) {
    const email = String(formData.get('email') || '').trim().toLowerCase();
    const password = String(formData.get('password') || '');
    if (!email || !password) return { error: 'Email and password are required' };
    // roomy for the password: only a new one has to fit the 72 the sign-in service takes
    if (email.length > MAX.email || password.length > 1_000) return { error: 'Invalid email or password' };
    if (!(await allowed('login', 10, 5, email))) return { error: TOO_MANY };

    try {
        if (!supabaseConfigured()) return { error: 'Sign-in is not set up.' };
        let user: { id: string; email: string; name: string };
        try {
            const u = await auth.signIn(email, password);
            user = { id: u.id, email: u.email, name: u.user_metadata?.name || email.split('@')[0] };
        } catch (e) {
            if (e instanceof SupabaseError && e.status >= 500) return { error: 'Sign-in service unavailable, try again.' };
            if (e instanceof SupabaseError && (e.code === 'email_not_confirmed' || /not confirmed/i.test(e.message))) {
                const u = await auth.findUserByEmail(email);
                if (u && (await allowed('verify-resend', 3, 15, email)) && (await sendVerification(u.id, email))) {
                    return { error: 'Confirm your email first. We just sent you a new link.' };
                }
                return { error: 'Confirm your email first, using the link we sent you.' };
            }
            return { error: 'Invalid email or password' };
        }
        const access = await checkAdmission(user.email, user.id);
        if (!access.allowed) return { error: access.reason || 'This account cannot sign in.' };
        const workspaceId = await ensureWorkspace(user.id, `${user.name}'s workspace`);
        const sid = await startSession({ userId: user.id, email: user.email, name: user.name, workspaceId, remember: formData.get('remember') === 'on' });
        await startSupabaseSession(email, password, workspaceId, sid); // email channel (Supabase Auth)
        await rememberBrowserCookieChoice(user.id, (await cookies()).get(CONSENT_COOKIE)?.value);
        return { success: true };
    } catch (err) {
        console.error('Login error:', err);
        return { error: 'An unexpected error occurred' };
    }
}

/** Creates the account unconfirmed; it can sign in only after the emailed link is used. */
export async function signup(prevState: any, formData: FormData) {
    const name = String(formData.get('name') || '').trim();
    const company = String(formData.get('company') || '').trim();
    const email = String(formData.get('email') || '').trim().toLowerCase();
    const password = String(formData.get('password') || '');

    if (!name || !email || !password) return { error: 'Name, email and password are required' };
    if (!EMAIL.test(email)) return { error: 'Enter a valid email address' };
    if (password.length < 8) return { error: 'Password must be at least 8 characters' };
    if (password.length > MAX.password) return { error: tooLong('Password', MAX.password) };
    if (email.length > MAX.email) return { error: tooLong('Email', MAX.email) };
    const badName = nameProblem(name, 'Name', 80) || nameProblem(company, 'Company', 80);
    if (badName) return { error: badName };
    if (formData.get('accept') !== 'on') return { error: 'Please accept the Terms and Privacy Policy to continue.' };
    if (!supabaseConfigured()) return { error: 'Sign-up needs the database: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to the server environment.' };
    if (!(await allowed('signup', 5, 10, email))) return { error: TOO_MANY };
    if (!canDeliverLinks()) return { error: 'Sign-up is unavailable right now: confirmation emails are not set up.' };

    try {
        const access = await checkAdmission(email);
        if (!access.allowed) return { error: access.reason || 'This email cannot create an account.' };

        let userId: string;
        try {
            userId = (await auth.createUser(email, password, name, { confirmed: false, company })).id;
        } catch (e) {
            if (!isDuplicate(e)) {
                if (e instanceof SupabaseError && e.status < 500) return { error: e.message };
                throw e;
            }
            const existing = await auth.findUserByEmail(email);
            const full = existing && (await auth.getUser(existing.id));
            if (!full || full.email_confirmed_at) return { error: 'An account with this email already exists — sign in instead.' };
            // signed up before but never confirmed: this form can't change that account. The mailbox gets a
            // link to choose the password, which also confirms the address.
            const sent = await sendPasswordLink(full.id, email, {
                subject: 'Finish your ScalePods account',
                heading: 'Finish creating your account',
                intro: 'This address already has a ScalePods account that was never confirmed. Choose your password to finish.',
                note: 'This link works once, for 30 minutes. If you did not sign up, you can safely ignore this email.',
            });
            if (!sent) return { error: 'We could not send the confirmation email. Please try again in a few minutes.' };
            return { success: true, verify: email };
        }
        await saveConsents(userId, { ...acceptedTerms('signup-form'), marketing: formData.get('marketing') === 'on' });
        await ensureWorkspace(userId, company || `${name}'s workspace`);
        if (!(await sendVerification(userId, email))) return { error: 'We could not send the confirmation email. Please try again in a few minutes.' };
        return { success: true, verify: email };
    } catch (err) {
        console.error('Signup error:', err);
        return { error: 'Could not create the account. Please try again.' };
    }
}

/** Runs from a button on /auth/verify, so mail scanners that only open links confirm nothing. */
export async function confirmEmail(prevState: any, formData: FormData) {
    const link = await readLink('verify-email', String(formData.get('token') || ''));
    if (!link) return { error: 'This link is invalid or has expired. Sign up again to get a new one.' };
    try {
        const user = await auth.getUser(link.sub);
        if (user.email.toLowerCase() !== link.email) return { error: 'This link is no longer valid.' };
        const storedHash = user.user_metadata?.email_verify_hash;
        if (storedHash && !constantTimeHexMatch(hashTokenNonce(link.nonce || ''), storedHash)) {
            return { error: 'This link has already been used or superseded.' };
        }
        if (!user.email_confirmed_at) {
            const access = await checkAdmission(user.email, user.id);
            if (!access.allowed) return { error: access.reason || 'This account cannot be activated.' };
            await auth.updateUser(user.id, {
                email_confirm: true,
                user_metadata: { ...user.user_metadata, email_verify_hash: null },
            });
        } else if (storedHash) {
            await auth.patchMetadata(user.id, { email_verify_hash: null });
        }
        return { success: true };
    } catch (err) {
        console.error('Confirm email error:', err);
        return { error: 'Could not confirm the email. Please try again.' };
    }
}

export async function googleSignInAvailable(): Promise<boolean> {
    const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key || !emailSignInConfigured()) return false;
    try {
        const r = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key }, next: { revalidate: 60 } });
        return !!(await r.json())?.external?.google;
    } catch {
        return false;
    }
}

/** Returns Google's sign-in address; Google sends the user back to /auth/callback. */
export async function googleSignIn(next: string, intent: 'login' | 'signup' = 'login', remember = false): Promise<{ url?: string; error?: string }> {
    if (!(await allowed('google', 20, 5))) return { error: TOO_MANY };
    const sb = await serverClient();
    if (!sb) return { error: 'Google sign-in is not set up.' };
    const h = await headers();
    // must be the host the visitor is on, or the browser won't send the sign-in cookie back (Supabase allow-lists it)
    const host = h.get('x-forwarded-host')?.split(',')[0].trim() || h.get('host') || '';
    const proto = h.get('x-forwarded-proto')?.split(',')[0].trim() || (/^(localhost|127\.)/.test(host) ? 'http' : 'https');
    const returnTo = sanitizeLocalRedirectPath(next, '/dashboard');
    const { data, error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${proto}://${host}/auth/callback?returnTo=${encodeURIComponent(returnTo)}${intent === 'signup' ? '&intent=signup' : ''}${remember === true ? '&remember=1' : ''}`, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
    });
    return error || !data.url ? { error: 'Could not start Google sign-in.' } : { url: data.url };
}

export async function logout() {
    await endThisDevice();
    (await cookies()).delete('auth_token');
    await endSupabaseSession();
    return { success: true };
}

/** Emails a one-time reset link. The answer is the same whether or not the account exists. */
export async function forgotPassword(prevState: any, formData: FormData) {
    const email = String(formData.get('email') || '').toLowerCase().trim();
    if (!EMAIL.test(email)) return { error: 'Enter a valid email address' };
    if (!(await allowed('forgot', 4, 15, email))) return { error: TOO_MANY };
    if (!supabaseConfigured() || !canDeliverLinks()) return { error: 'Password reset is unavailable right now. Contact support.' };

    try {
        const found = await auth.findUserByEmail(email);
        if (found) {
            await sendPasswordLink(found.id, email, {
                subject: 'Reset your ScalePods password',
                heading: 'Reset your password',
                intro: 'We received a request to reset the password for your ScalePods account. Use the button below to choose a new one.',
                note: 'This link works once, for 30 minutes. If you did not ask for it, ignore this email and your password stays the same.',
            });
        }
        return { success: true, requestedAt: Date.now() };
    } catch (err) {
        console.error('Forgot password error:', (err as Error)?.message || 'unknown');
        return { success: true, requestedAt: Date.now() };
    }
}

export async function resetPassword(prevState: any, formData: FormData) {
    const token = String(formData.get('token') || '');
    const password = String(formData.get('password') || '');
    const confirmPassword = String(formData.get('confirmPassword') || '');

    if (!token || !password || !confirmPassword) return { error: 'All fields are required' };
    if (password !== confirmPassword) return { error: 'Passwords do not match' };
    if (password.length > MAX.password) return { error: tooLong('Password', MAX.password) };
    if (password.length < 8) return { error: 'Password must be at least 8 characters' };

    const invalid = { error: 'Invalid or expired reset link. Please request a new one.' };
    const link = await readLink('password-reset', token);
    if (!link) return invalid;

    try {
        const user = await auth.getUser(link.sub);
        const matchesResetHash = constantTimeHexMatch(
            hashTokenNonce(link.nonce || ''),
            user.user_metadata?.pw_reset
        );
        if (user.email.toLowerCase() !== link.email || !matchesResetHash) return invalid;
        // using the link also proves the address, so an unconfirmed account becomes confirmed if the rules allow it
        const confirm = !user.email_confirmed_at && (await checkAdmission(user.email, user.id)).allowed;
        await auth.updateUser(user.id, {
            password,
            user_metadata: { ...user.user_metadata, pw_reset: null },
            ...(confirm ? { email_confirm: true } : {}),
        });
        // whoever was signed in with the old password has to sign in again
        await endAllSessions(user.id, 'password reset').catch((e) => console.error('Reset password, sign-out:', e?.message));
        return { success: true, message: 'Password updated successfully. Redirecting to login…' };
    } catch (err) {
        console.error('Reset password error:', (err as Error)?.message || 'unknown');
        return { error: 'An unexpected error occurred' };
    }
}
