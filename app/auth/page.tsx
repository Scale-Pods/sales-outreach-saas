import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { jwtVerify } from "jose";
import { AuthForms } from "@/components/auth/auth-forms";
import { Logo } from "@/components/brand/logo";
import { getAuthSecret } from "@/lib/demo-auth";
import { isSignedOutToken } from "@/lib/auth/sessions";
import { BLOCKED_REASON } from "@/lib/platform/domain-restrictions";
import { sanitizeLocalRedirectPath } from "@/lib/email/url-safety";

export const metadata = { title: "Sign in · ScalePods" };

// only these texts are ever shown: nothing from the address bar is echoed back to the visitor
const DENIED: Record<string, string> = {
    domain_restricted: BLOCKED_REASON,
    domain_limit_reached: "Your company has used all the accounts its plan allows, or its free allowance has run out. Ask your admin to upgrade, or contact support.",
    signup_blocked: "That Google account can't sign up. Use your work email; if you did, your company has reached its account limit.",
    cancelled: "Google sign-in was cancelled.",
    no_account: "There is no ScalePods account for that Google address yet. Use \"Sign up with Google\" below to create one.",
    signin_failed: "Sign-in could not be completed. Please try again.",
};

export default async function AuthPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const q = await searchParams;
    const token = (await cookies()).get("auth_token")?.value;
    if (token && (await jwtVerify(token, getAuthSecret()).catch(() => null)) && !(await isSignedOutToken(token))) {
        const rawNext = typeof q.next === "string" ? q.next : typeof q.returnTo === "string" ? q.returnTo : "";
        redirect(sanitizeLocalRedirectPath(rawNext, "/dashboard"));
    }
    const error = typeof q.error === "string" ? DENIED[q.error] : undefined;

    return (
        <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-6 bg-canvas px-4 py-10">
            <Link href="/" aria-label="ScalePods home">
                <Logo />
            </Link>
            <div className="glass w-full max-w-[440px] rounded-2xl p-6 sm:p-8">
                {error && (
                    <p role="alert" className="mb-5 rounded-xl border border-line bg-tint/[0.05] px-3.5 py-3 text-[13px] leading-relaxed text-danger">
                        {error}
                    </p>
                )}
                {q.verified === "1" && (
                    <p role="status" className="mb-5 rounded-xl border border-line bg-tint/[0.05] px-3.5 py-3 text-[13px] leading-relaxed text-success">
                        Email confirmed. Sign in to open your workspace.
                    </p>
                )}
                <AuthForms defaultMode={q.mode === "signup" ? "signup" : "login"} />
            </div>
        </main>
    );
}
