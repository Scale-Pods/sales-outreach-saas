"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Upgrade / buy-a-plan in a window on top of the page the user is on, so they never leave it.
 * Anything can open it with openUpgrade(); links to the Billing page are caught automatically
 * (mark a link data-no-modal to keep the normal navigation, e.g. "Manage plan"). The checkout is the same
 * one the Billing page uses (plans, proration preview, Razorpay). After payment the plan is reloaded and
 * the window closes, leaving the user exactly where they were.
 */
const EVENT = "sp:open-upgrade";

export function openUpgrade(reason?: string) {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT, { detail: { reason } }));
}

const BillingPlans = dynamic(() => import("@/components/email/SupabaseBillingView").then((m) => m.SupabaseBillingView), {
    ssr: false,
    loading: () => <div className="glass h-64 animate-pulse rounded-2xl" />,
});

/** a link that goes to billing, in any of the forms the app uses */
function isBillingHref(href: string): boolean {
    try {
        const u = new URL(href, window.location.origin);
        if (u.origin !== window.location.origin) return false;
        if (u.pathname.replace(/\/$/, "") === "/dashboard/billing") return true;
        return u.pathname.startsWith("/dashboard/email") && u.searchParams.get("section") === "billing";
    } catch {
        return false;
    }
}

export function UpgradeModalHost() {
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState<string | undefined>();
    const [done, setDone] = useState(false);
    const router = useRouter();
    const pathname = usePathname();

    useEffect(() => {
        const onOpen = (e: Event) => {
            setReason((e as CustomEvent).detail?.reason);
            setDone(false);
            setOpen(true);
        };
        window.addEventListener(EVENT, onOpen);
        return () => window.removeEventListener(EVENT, onOpen);
    }, []);

    // links to Billing open this window instead (the Billing page itself keeps working normally)
    useEffect(() => {
        if (pathname.startsWith("/dashboard/billing")) return;
        const onClick = (e: MouseEvent) => {
            if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
            if (!a || a.target === "_blank" || a.hasAttribute("download") || a.closest("[data-no-modal]")) return;
            if (!isBillingHref(a.getAttribute("href") || "")) return;
            e.preventDefault();
            e.stopPropagation();
            openUpgrade();
        };
        document.addEventListener("click", onClick, true);
        return () => document.removeEventListener("click", onClick, true);
    }, [pathname]);

    const activated = useCallback(() => {
        setDone(true);
        window.dispatchEvent(new CustomEvent("scalepods:plan-updated"));
        window.dispatchEvent(new Event("sp:server-creds")); // the setup guide re-checks
        router.refresh(); // pages re-read the plan; the user stays on the same page and step
        setTimeout(() => setOpen(false), 2200);
    }, [router]);

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent overlayClassName="z-[540]" className="z-[550] max-w-6xl bg-surface pb-24 text-fg border shadow-2xl" style={{ borderColor: "var(--line)" }}>
                <DialogHeader>
                    <DialogTitle>{done ? "Plan upgraded" : "Choose a plan"}</DialogTitle>
                    <DialogDescription>
                        {done ? "You're back where you were. The new limits are live now." : reason || "Pick a plan and pay here. You stay on this page and carry on right after."}
                    </DialogDescription>
                </DialogHeader>
                {open && <BillingPlans plansOnly onActivated={activated} />}
            </DialogContent>
        </Dialog>
    );
}
