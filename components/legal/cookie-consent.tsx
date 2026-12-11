"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Switch } from "@/components/ui/switch";

const NAME = "sp_consent";
const OPEN = "sp:cookie-settings";

export type CookieChoice = { analytics: boolean; marketing: boolean };

/** The saved choice, or null. Anything optional (analytics, ads) must check this before it loads. */
export function cookieChoice(): CookieChoice | null {
    const m = typeof document !== "undefined" && document.cookie.match(/(?:^|;\s*)sp_consent=a([01])m([01])/);
    return m ? { analytics: m[1] === "1", marketing: m[2] === "1" } : null;
}

export const openCookieSettings = () => window.dispatchEvent(new Event(OPEN));

const OPTIONAL = [
    { key: "analytics", label: "Analytics", note: "Not used today. Stays off unless you allow it." },
    { key: "marketing", label: "Marketing", note: "Not used today. Stays off unless you allow it." },
] as const;

/** Cookie notice for the public pages; reopened from "Cookie settings" in the footer. */
export function CookieConsent() {
    const path = usePathname();
    const inApp = path.startsWith("/dashboard") || path.startsWith("/admin");
    const [open, setOpen] = useState(false);
    const [manage, setManage] = useState(false);
    const [choice, setChoice] = useState<CookieChoice>({ analytics: false, marketing: false });

    useEffect(() => {
        const saved = cookieChoice();
        if (saved) setChoice(saved);
        else if (!inApp) setOpen(true);
        const reopen = () => {
            setChoice(cookieChoice() ?? { analytics: false, marketing: false });
            setManage(true);
            setOpen(true);
        };
        window.addEventListener(OPEN, reopen);
        return () => window.removeEventListener(OPEN, reopen);
    }, [inApp]);

    if (!open || inApp) return null;

    const save = (c: CookieChoice) => {
        const secure = location.protocol === "https:" ? "; Secure" : "";
        document.cookie = `${NAME}=a${+c.analytics}m${+c.marketing}; Max-Age=15552000; Path=/; SameSite=Lax${secure}`;
        setChoice(c);
        setOpen(false);
        setManage(false);
    };

    return (
        <div role="dialog" aria-label="Cookie choices" className="fixed inset-x-3 bottom-3 z-[60] max-h-[80dvh] overflow-y-auto rounded-2xl border border-line bg-surface p-4 shadow-2xl sm:left-4 sm:right-auto sm:w-[380px]">
            <p className="text-[13px] font-semibold text-fg">Cookies</p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-fg-2">
                We use cookies that are needed to sign you in. Optional ones are used only if you allow them.{" "}
                <Link href="/legal/cookies" className="text-brand underline">Details</Link>
            </p>
            {manage && (
                <div className="mt-3 space-y-3 border-t border-line pt-3">
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <p className="text-[12.5px] font-medium text-fg">Necessary</p>
                            <p className="text-[11.5px] text-fg-3">Sign-in, security and your choices.</p>
                        </div>
                        <Switch checked disabled aria-label="Necessary cookies, always on" />
                    </div>
                    {OPTIONAL.map((o) => (
                        <div key={o.key} className="flex items-start justify-between gap-3">
                            <div>
                                <p className="text-[12.5px] font-medium text-fg">{o.label}</p>
                                <p className="text-[11.5px] text-fg-3">{o.note}</p>
                            </div>
                            <Switch checked={choice[o.key]} onCheckedChange={(v) => setChoice({ ...choice, [o.key]: v })} aria-label={`${o.label} cookies`} />
                        </div>
                    ))}
                </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
                {manage ? (
                    <button type="button" onClick={() => save(choice)} className="sp-btn border border-line bg-surface text-fg">Save choices</button>
                ) : (
                    <button type="button" onClick={() => setManage(true)} className="sp-btn text-fg-2">Manage</button>
                )}
                {/* the same weight for both answers */}
                <button type="button" onClick={() => save({ analytics: false, marketing: false })} className="sp-btn border border-line bg-surface text-fg">Reject optional</button>
                <button type="button" onClick={() => save({ analytics: true, marketing: true })} className="sp-btn border border-line bg-surface text-fg">Accept all</button>
            </div>
        </div>
    );
}
