/**
 * The developer portal asks for the same two things as the email operations pages: an allowed admin
 * account, and an authenticator code entered for this sign-in.
 */
import { HttpError } from "@/lib/platform/api";
import { requirePlatformAdmin, type AdminSession } from "@/lib/admin/server";
import { AdminAuthError, requirePlatformAdmin as requireAuthenticator } from "@/lib/email/admin/auth";

export const CODE_NEEDED = "Enter your authenticator code first: open Overview in the developer portal.";

/** Throws AdminAuthError unless `email` has passed the authenticator step. */
export async function requireSecondFactor(email: string) {
    const factor = await requireAuthenticator("workspace.inspect");
    // the authenticator sign-in has to belong to the same person as the app sign-in
    if (factor.email.toLowerCase() !== email.toLowerCase()) {
        throw new AdminAuthError(401, "UNAUTHORIZED", "Sign in again to continue.");
    }
}

/** For portal API routes. */
export async function requirePortalAdmin(): Promise<AdminSession> {
    const session = await requirePlatformAdmin();
    try {
        await requireSecondFactor(session.email);
    } catch (err) {
        if (err instanceof AdminAuthError) throw new HttpError(err.statusCode >= 500 ? 503 : 403, err.statusCode >= 500 ? "Could not check your admin access. Try again." : CODE_NEEDED);
        throw err;
    }
    return session;
}
