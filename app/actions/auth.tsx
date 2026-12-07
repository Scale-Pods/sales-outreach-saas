'use server';

import { cookies } from 'next/headers';
import { SignJWT } from 'jose';
import { comparePassword, hashPassword } from '@/lib/auth-utils';
import {
    authSecret,
    createResetToken,
    getDemoUser,
    updateDemoPassword,
    verifyResetToken,
} from '@/lib/demo-auth';
import { SupabaseError, auth, ensureWorkspace, supabaseConfigured } from '@/lib/supabase/admin';
import { endSupabaseSession, startSupabaseSession } from '@/lib/platform/supabase-session';

function resolveAppUrl(originFromClient?: string | null): string {
    const clean = (u: string) => u.replace(/\/$/, '');
    if (originFromClient && /^https?:\/\//.test(originFromClient)) return clean(originFromClient);
    if (process.env.NEXT_PUBLIC_APP_URL) return clean(process.env.NEXT_PUBLIC_APP_URL);
    return 'http://localhost:3000';
}

/** Session cookie. workspaceId is the Supabase workspaces.id the voice scheduler uses. */
async function startSession(p: { userId: string; email: string; name: string; workspaceId?: string }) {
    const token = await new SignJWT({ userId: p.userId, email: p.email, name: p.name, ...(p.workspaceId ? { workspaceId: p.workspaceId } : {}) })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('8h')
        .sign(authSecret);
    (await cookies()).set('auth_token', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 8 * 60 * 60,
        path: '/',
    });
}

const isDuplicate = (e: unknown) => e instanceof SupabaseError && (e.status === 422 || /already|registered|exists/i.test(e.message));

export async function login(prevState: any, formData: FormData) {
    const email = String(formData.get('email') || '').trim().toLowerCase();
    const password = String(formData.get('password') || '');
    if (!email || !password) return { error: 'Email and password are required' };

    try {
        const demo = getDemoUser(email);
        const demoOk = demo ? await comparePassword(password, demo.password_hash) : false;

        if (supabaseConfigured()) {
            let user: { id: string; email: string; name: string } | null = null;
            try {
                const u = await auth.signIn(email, password);
                user = { id: u.id, email: u.email, name: u.user_metadata?.name || email.split('@')[0] };
            } catch (e) {
                if (!demoOk) {
                    if (e instanceof SupabaseError && e.status >= 500) return { error: 'Sign-in service unavailable, try again.' };
                    return { error: 'Invalid email or password' };
                }
            }
            // The built-in demo account gets a real Supabase user + workspace on first sign-in.
            if (!user && demoOk && demo) {
                try {
                    const u = await auth.createUser(email, password, demo.name);
                    user = { id: u.id, email, name: demo.name };
                } catch (e) {
                    if (!isDuplicate(e)) throw e;
                    const u = await auth.findUserByEmail(email);
                    if (!u) return { error: 'Invalid email or password' };
                    user = { id: u.id, email, name: demo.name };
                }
            }
            if (!user) return { error: 'Invalid email or password' };
            const workspaceId = await ensureWorkspace(user.id, `${user.name}'s workspace`);
            await startSession({ userId: user.id, email: user.email, name: user.name, workspaceId });
            await startSupabaseSession(email, password, workspaceId); // email channel (Supabase Auth)
            return { success: true };
        }

        if (!demo || !demoOk) return { error: 'Invalid email or password' };
        await startSession({ userId: demo.id, email: demo.email, name: demo.name });
        return { success: true };
    } catch (err) {
        console.error('Login error:', err);
        return { error: 'An unexpected error occurred' };
    }
}

export async function signup(prevState: any, formData: FormData) {
    const name = String(formData.get('name') || '').trim();
    const company = String(formData.get('company') || '').trim();
    const email = String(formData.get('email') || '').trim().toLowerCase();
    const password = String(formData.get('password') || '');

    if (!name || !email || !password) return { error: 'Name, email and password are required' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Enter a valid email address' };
    if (password.length < 8) return { error: 'Password must be at least 8 characters' };
    if (!supabaseConfigured()) return { error: 'Sign-up needs the database: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to the server environment.' };

    try {
        let userId: string;
        try {
            userId = (await auth.createUser(email, password, name)).id;
        } catch (e) {
            if (isDuplicate(e)) return { error: 'An account with this email already exists — sign in instead.' };
            if (e instanceof SupabaseError && e.status < 500) return { error: e.message };
            throw e;
        }
        const workspaceId = await ensureWorkspace(userId, company || `${name}'s workspace`);
        await startSession({ userId, email, name, workspaceId });
        await startSupabaseSession(email, password, workspaceId); // email channel (Supabase Auth)
        return { success: true };
    } catch (err) {
        console.error('Signup error:', err);
        return { error: 'Could not create the account. Please try again.' };
    }
}

export async function logout() {
    (await cookies()).delete('auth_token');
    await endSupabaseSession();
    return { success: true };
}

export async function forgotPassword(prevState: any, formData: FormData) {
    const email = String(formData.get('email') || '').toLowerCase().trim();
    const origin = formData.get('origin') as string | null;

    if (!email) return { error: 'Email is required' };

    try {
        // No mail provider is wired yet: return the reset link on screen when the account exists.
        const exists = !!getDemoUser(email) || (supabaseConfigured() && !!(await auth.findUserByEmail(email).catch(() => null)));
        if (exists) {
            const token = await createResetToken(email);
            const demoResetUrl = `${resolveAppUrl(origin)}/reset-password?token=${encodeURIComponent(token)}`;
            console.info('[ScalePods Sales OS] Password reset link:', demoResetUrl);
            return { success: true, demoResetUrl };
        }

        return { success: true };
    } catch (err) {
        console.error('Forgot password error:', err);
        return { error: 'An unexpected error occurred' };
    }
}

export async function resetPassword(prevState: any, formData: FormData) {
    const token = String(formData.get('token') || '');
    const password = String(formData.get('password') || '');
    const confirmPassword = String(formData.get('confirmPassword') || '');

    if (!token || !password || !confirmPassword) {
        return { error: 'All fields are required' };
    }
    if (password !== confirmPassword) {
        return { error: 'Passwords do not match' };
    }
    if (password.length < 8) {
        return { error: 'Password must be at least 8 characters' };
    }

    const email = await verifyResetToken(token);
    if (!email) return { error: 'Invalid or expired reset link. Please request a new one.' };

    try {
        let updated = false;
        if (supabaseConfigured()) {
            const u = await auth.findUserByEmail(email).catch(() => null);
            if (u) {
                await auth.updatePassword(u.id, password);
                updated = true;
            }
        }
        if (getDemoUser(email)) {
            updateDemoPassword(email, await hashPassword(password));
            updated = true;
        }
        if (!updated) return { error: 'Invalid or expired reset link. Please request a new one.' };
        return { success: true, message: 'Password updated successfully. Redirecting to login…' };
    } catch (err) {
        console.error('Reset password error:', err);
        return { error: 'An unexpected error occurred' };
    }
}
