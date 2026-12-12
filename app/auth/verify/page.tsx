"use client";

import Link from "next/link";
import { Suspense, useActionState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { confirmEmail } from "@/app/actions/auth";
import { Logo } from "@/components/brand/logo";

function Confirm() {
    const token = useSearchParams().get("token") || "";
    const [state, action, pending] = useActionState(confirmEmail, null as { success?: boolean; error?: string } | null);
    useEffect(() => {
        if (state?.success) window.location.href = "/auth?verified=1";
    }, [state]);

    return (
        <form action={action} className="space-y-4 text-center">
            <input type="hidden" name="token" value={token} />
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">Confirm your email</h1>
            <p className="text-[13.5px] leading-relaxed text-fg-3">Press the button to finish creating your account.</p>
            {state?.error && <p role="alert" className="text-[13px] text-danger">{state.error}</p>}
            <button type="submit" disabled={pending || !token} className="sp-btn sp-btn-primary w-full justify-center">
                {pending ? "Confirming…" : "Confirm my email"}
            </button>
            <Link href="/auth" className="block text-[13px] font-semibold text-brand">Back to sign in</Link>
        </form>
    );
}

export default function VerifyEmailPage() {
    return (
        <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-6 bg-canvas px-4 py-10">
            <Link href="/" aria-label="ScalePods home">
                <Logo />
            </Link>
            <div className="glass w-full max-w-[440px] rounded-2xl p-6 sm:p-8">
                <Suspense fallback={null}>
                    <Confirm />
                </Suspense>
            </div>
        </main>
    );
}
