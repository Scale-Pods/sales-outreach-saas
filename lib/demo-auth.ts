/**
 * Local demo authentication store.
 *
 * The app runs without a database in demo mode. The demo account's
 * password is fixed.
 */

export const DEMO_EMAIL = 'demo@scalepods.co';
export const DEMO_PASSWORD = 'ScalePods2026!';

const DEMO_PASSWORD_HASH = '$2b$10$MUwdVx/Dm4oB63bH0spH.efIMsoggWCTi9JFRa4jFSRpg5fg0nK22';

const JWT_SECRET = process.env.JWT_SECRET || 'your-fallback-secret-change-this';
export const authSecret = new TextEncoder().encode(JWT_SECRET);

export interface DemoUser {
    id: string;
    email: string;
    name: string;
    password_hash: string;
    role: 'Workspace Admin';
}

/** The built-in demo account. */
export function getDemoUser(email: string): DemoUser | null {
    const normalized = email.trim().toLowerCase();
    if (normalized !== DEMO_EMAIL) return null;
    return { id: 'demo-user-1', email: normalized, name: 'ScalePods Demo', password_hash: DEMO_PASSWORD_HASH, role: 'Workspace Admin' };
}
