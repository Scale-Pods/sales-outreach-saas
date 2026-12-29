"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Switch } from "@/components/ui/switch";
import { CONSENT_COOKIE, CONSENT_PATTERN } from "@/lib/analytics/shared";

const OPEN = "sp:cookie-settings";
/** Fired after a choice is saved, so the analytics tracker can start or stop. */
export const CONSENT_CHANGED = "sp:consent";

export type CookieChoice = { analytics: boolean };

/** The saved choice, or null. Anything optional must check this before it loads. */
export function cookieChoice(): CookieChoice | null {
    const m = typeof document !== "undefined" && document.cookie.match(CONSENT_PATTERN);
    return m ? { analytics: m[1] === "1" } : null;
}

/** Remembered for a year, so a returning visitor is not asked again. */
function writeChoice(allow: boolean) {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${CONSENT_COOKIE}=v2a${+allow}; Max-Age=31536000; Path=/; SameSite=Lax${secure}`;
}

export const openCookieSettings = () => window.dispatchEvent(new Event(OPEN));

/** Cookie notice on every page until a choice is made; reopened from "Manage cookies". */
export function CookieConsent() {
    const path = usePathname();
    const portal = path.startsWith("/admin");
    const [open, setOpen] = useState(false);
    const [manage, setManage] = useState(false);
    const [analytics, setAnalytics] = useState(true); // preselected; nothing is recorded until a choice is saved

    useEffect(() => {
        if (window.self !== window.top) return; // inside the portal's heatmap preview
        let alive = true;
        const saved = cookieChoice();
        if (saved) setAnalytics(saved.analytics);
        else if (!portal) {
            // a returning signed-in user who answered before (another browser, cleared cookies) is not asked again
            fetch("/api/analytics/consent", { cache: "no-store" })
                .then((r) => (r.ok ? r.json() : null))
                .catch(() => null)
                .then((r) => {
                    if (!alive) return;
                    if (typeof r?.analytics === "boolean") {
                        writeChoice(r.analytics);
                        setAnalytics(r.analytics);
                        window.dispatchEvent(new Event(CONSENT_CHANGED));
                    } else if (!cookieChoice()) setOpen(true);
                });
        }
        const reopen = () => {
            setAnalytics(cookieChoice()?.analytics ?? true);
            setManage(true);
            setOpen(true);
        };
        window.addEventListener(OPEN, reopen);
        return () => {
            alive = false;
            window.removeEventListener(OPEN, reopen);
        };
    }, [portal]);

    if (!open || portal) return null;

    const save = (allow: boolean) => {
        writeChoice(allow);
        setAnalytics(allow);
        setOpen(false);
        setManage(false);
        window.dispatchEvent(new Event(CONSENT_CHANGED));
        void fetch("/api/analytics/consent", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ analytics: allow }) }).catch(() => undefined);
    };

    const button = "sp-btn flex-1 justify-center whitespace-nowrap border border-line bg-surface text-fg";

    return (
        <div role="dialog" aria-label="Cookie choices" data-no-track className="fixed inset-x-3 bottom-3 z-[260] max-h-[80dvh] overflow-y-auto rounded-2xl border border-line bg-surface p-4 shadow-2xl sm:left-4 sm:right-auto sm:w-[420px]">
            <p className="text-[13px] font-semibold text-fg">Cookies</p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-fg-2">
                Necessary cookies keep you signed in, and we count page visits and clicks without identifying you. “Accept all” also lets us recognise your browser and link activity to your account.{" "}
                <Link href="/legal/cookies" className="text-brand underline">Details</Link>
            </p>
            {manage && (
                <div className="mt-3 space-y-3 border-t border-line pt-3">
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <p className="text-[12.5px] font-medium text-fg">Necessary</p>
                            <p className="text-[11.5px] text-fg-3">Sign-in, security and your choices. Always on.</p>
                        </div>
                        <Switch checked disabled aria-label="Necessary cookies, always on" />
                    </div>
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <p className="text-[12.5px] font-medium text-fg">Analytics</p>
                            <p className="text-[11.5px] text-fg-3">Recognises you on later visits and links activity to your account. What you type is never recorded.</p>
                        </div>
                        <Switch checked={analytics} onCheckedChange={setAnalytics} aria-label="Analytics cookies" />
                    </div>
                </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
                {manage ? (
                    <button type="button" onClick={() => save(analytics)} className={button}>Save choices</button>
                ) : (
                    <button type="button" onClick={() => setManage(true)} className={button}>Manage cookies</button>
                )}
                {/* the same weight for both answers */}
                <button type="button" onClick={() => save(false)} className={button}>Accept necessary</button>
                <button type="button" onClick={() => save(true)} className={button}>Accept all</button>
            </div>
        </div>
    );
}
