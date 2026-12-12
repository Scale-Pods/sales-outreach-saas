"use client";

import Link from "next/link";
import { LEGAL_LINKS } from "@/lib/legal/links";
import { openCookieSettings } from "@/components/legal/cookie-consent";

/** The policy links shown under public page footers. */
export function FooterLegal() {
    const all = [...LEGAL_LINKS, { label: "Refund Policy", href: "/refund-policy" }, { label: "Privacy Center", href: "/privacy-center" }];
    return (
        <nav aria-label="Legal" className="mx-auto mt-10 max-w-[1720px] border-t border-line pt-6">
            <div className="mb-3 text-[11.5px] font-medium text-fg-2">
                <Link href="/legal" className="hover:text-fg">Legal and privacy</Link>
            </div>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-2 text-[11.5px] text-fg-3 sm:grid-cols-3 lg:grid-cols-6">
                {all.map((l) => (
                    <li key={l.href}>
                        <Link href={l.href} className="transition-colors hover:text-fg">{l.label}</Link>
                    </li>
                ))}
                <li>
                    <button type="button" onClick={openCookieSettings} className="transition-colors hover:text-fg">Cookie settings</button>
                </li>
            </ul>
        </nav>
    );
}
