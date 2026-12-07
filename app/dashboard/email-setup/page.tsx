"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Mail, RefreshCw } from "lucide-react";
import { Button, Callout, Page, PageHeader } from "@/components/saas/ui";

/** Shown instead of the email channel when its sign-in can't be opened (instead of signing the user out). */
function Body() {
    const reason = useSearchParams().get("reason");
    return (
        <Page>
            <PageHeader icon={Mail} accent="#60A5FA" eyebrow="Email" title="Email isn't available yet" description="Voice and the rest of the dashboard keep working normally." />
            {reason === "key" ? (
                <Callout tone="amber" title="One setting is missing on the server">
                    The email channel signs in through Supabase and needs <b>SUPABASE_PUBLISHABLE_KEY</b>. Copy it from Supabase → Project Settings → API Keys (the
                    publishable key <code>sb_publishable_…</code> or the legacy anon key), add it to the environment (.env.local and Vercel), then restart or redeploy.
                </Callout>
            ) : (
                <Callout tone="amber" title="Your email session could not be opened">
                    Try again. If it keeps happening, sign out and sign in once more; if that does not help, contact support.
                </Callout>
            )}
            <div className="flex flex-wrap gap-2">
                <Button variant="primary" icon={RefreshCw} href="/api/auth/email-session?next=/dashboard/email">
                    Try again
                </Button>
                <Button variant="secondary" href="/dashboard">
                    Back to dashboard
                </Button>
            </div>
        </Page>
    );
}

export default function EmailSetupPage() {
    return (
        <Suspense fallback={null}>
            <Body />
        </Suspense>
    );
}
