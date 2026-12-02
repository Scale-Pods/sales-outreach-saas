/**
 * Local demo authentication store.
 *
 * The app runs without a database in demo mode. Credentials and password
 * changes live in memory for the lifetime of the server process only.
 */
import { SignJWT, jwtVerify } from 'jose';

export const DEMO_EMAIL = 'demo@scalepods.co';
export const DEMO_PASSWORD = 'ScalePods2026!';

const DEMO_PASSWORD_HASH = '$2b$10$MUwdVx/Dm4oB63bH0spH.efIMsoggWCTi9JFRa4jFSRpg5fg0nK22';

const passwordOverrides = new Map<string, { hash: string; changedAt: string }>();

const JWT_SECRET = process.env.JWT_SECRET || 'your-fallback-secret-change-this';
export const authSecret = new TextEncoder().encode(JWT_SECRET);

export interface DemoUser {
    id: string;
    email: string;
    name: string;
    password_hash: string;
    passwords_changed_at: string;
    role: 'Workspace Admin';
}

/** Return the demo user with any runtime password change applied. */
export function getDemoUser(email: string): DemoUser | null {
    const normalized = email.trim().toLowerCase();
    const override = passwordOverrides.get(normalized);

    if (normalized === DEMO_EMAIL) {
        return {
            id: 'demo-user-1',
            email: normalized,
            name: 'ScalePods Demo',
            password_hash: override?.hash ?? DEMO_PASSWORD_HASH,
            passwords_changed_at: override?.changedAt ?? new Date(0).toISOString(),
            role: 'Workspace Admin',
        };
    }

    return null;
}

export function updateDemoPassword(email: string, hash: string) {
    passwordOverrides.set(email.trim().toLowerCase(), {
        hash,
        changedAt: new Date().toISOString(),
    });
}

export async function createResetToken(email: string): Promise<string> {
    return new SignJWT({ email, purpose: 'password-reset' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('15m')
        .sign(authSecret);
}

export async function verifyResetToken(token: string): Promise<string | null> {
    try {
        const { payload } = await jwtVerify(token, authSecret);
        if (payload.purpose !== 'password-reset' || typeof payload.email !== 'string') return null;
        return payload.email.toLowerCase();
    } catch {
        return null;
    }
}
