"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, BookOpen, CreditCard, Home, LayoutDashboard, LifeBuoy, Mail, Phone, SearchX, Tag } from "lucide-react";
import { ErrorScreen } from "@/components/platform/error-screen";

/**
 * 404 for any address that does not exist. Inside the workspace (/dashboard/…) it offers the
 * workspace pages; elsewhere the public pages. (Unknown /api/* addresses answer JSON: app/api/[...path].)
 */
export default function NotFound() {
    // read the address in the browser: on the server a not-found render does not know the original URL
    const [path, setPath] = useState<string | null>(null);
    useEffect(() => setPath(window.location.pathname), []);
    const router = useRouter();
    if (path === null) return <div className="app-canvas min-h-[100dvh]" />;
    const inApp = path.startsWith("/dashboard") || path.startsWith("/admin");
    const back = { label: "Go back", icon: ArrowLeft, onClick: () => (window.history.length > 1 ? router.back() : router.push(inApp ? "/dashboard" : "/")) };

    return inApp ? (
        <ErrorScreen
            code="404"
            icon={SearchX}
            eyebrow="Page not found"
            title="This page isn't in your workspace"
            message={
                <>
                    <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[12.5px] text-white/80">{path}</code> doesn't exist, or it moved. Pick a place below, or go back to where you were.
                </>
            }
            actions={[{ label: "Open dashboard", href: "/dashboard", primary: true, icon: LayoutDashboard }, back]}
            links={[
                { label: "Voice", hint: "Agents, campaigns, call logs", href: "/dashboard/voice", icon: Phone },
                { label: "Email", hint: "Inboxes, campaigns, Unibox", href: "/dashboard/email", icon: Mail },
                { label: "Billing", hint: "Plan, usage, invoices", href: "/dashboard/billing", icon: CreditCard },
                { label: "Help & support", hint: "Guides and tickets", href: "/dashboard/support", icon: LifeBuoy },
            ]}
        />
    ) : (
        <ErrorScreen
            code="404"
            icon={SearchX}
            eyebrow="Page not found"
            title="We couldn't find that page"
            message="The link may be broken or the page may have moved. Check the address, or use one of the links below."
            actions={[{ label: "Go to homepage", href: "/", primary: true, icon: Home }, back]}
            links={[
                { label: "Pricing", hint: "Plans for voice + email", href: "/pricing", icon: Tag },
                { label: "Help center", hint: "Guides and troubleshooting", href: "/help", icon: BookOpen },
                { label: "Sign in", hint: "Open your workspace", href: "/", icon: LayoutDashboard },
                { label: "Contact", hint: "Talk to the team", href: "/contact", icon: LifeBuoy },
            ]}
        />
    );
}
