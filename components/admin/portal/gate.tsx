import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminMfaGate } from "@/components/email/admin/AdminMfaGate";
import { payload } from "@/lib/admin/server";
import { requireSecondFactor } from "@/lib/admin/portal-auth";
import { AdminAuthError } from "@/lib/email/admin/auth";

/** Shows a portal page only after the authenticator step; otherwise the same code screen as email. */
export async function PortalGate({ next, children }: { next: string; children: React.ReactNode }) {
    const email = String((await payload())?.email || "");
    if (!email) redirect(`/?next=${encodeURIComponent(next)}`);
    let failure: unknown = null;
    try {
        await requireSecondFactor(email);
    } catch (err) {
        failure = err;
    }
    if (!failure) return <>{children}</>;

    if (failure instanceof AdminAuthError) {
        if (failure.statusCode === 401) {
            // open the email sign-in once for this app session, then come back
            const triedRecently = (await cookies()).get("sp_email_session_tried")?.value === "1";
            if (!triedRecently) redirect(`/api/auth/email-session?next=${encodeURIComponent(next)}`);
            redirect(`/?next=${encodeURIComponent(next)}`);
        }
        if (failure.code === "MFA_REQUIRED") return <AdminMfaGate mode="mfa_required" userEmail={email} />;
        return <AdminMfaGate mode="forbidden" userEmail={email} errorMessage={failure.message} />;
    }
    return <AdminMfaGate mode="forbidden" userEmail={email} errorMessage="Could not check your admin access. Try again." />;
}
