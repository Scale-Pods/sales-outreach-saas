"use client";

import Image from "next/image";
import Link from "next/link";
import { Logo, LogoMark } from "@/components/brand/logo";
import { FooterLegal } from "@/components/legal/footer-legal";
import { ThemeToggle } from "@/components/platform/theme";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { ArrowRight, Check, Menu, X } from "lucide-react";

const BLUE = "#0066FF";
const GREEN = "#00C48C";


const NAV = [
    { label: "Platform", href: "/#features" },
    { label: "Pricing", href: "/pricing" },
    { label: "Docs", href: "/docs" },
];

const FOOTER_PRODUCT = [
    { label: "Platform", href: "/#features" },
    { label: "Pricing", href: "/pricing" },
    { label: "Documentation", href: "/docs" },
];

const FOOTER_RESOURCES = [
    { label: "Help center", href: "/help" },
    { label: "Legal and privacy", href: "/legal" },
    { label: "Contact us", href: "/contact" },
];


export function PublicShell({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const [menuOpen, setMenuOpen] = useState(false);

    return (
        <div className="relative min-h-screen overflow-x-hidden text-fg" style={{ background: "rgb(var(--canvas))" }}>

            <header
                className="fixed inset-x-0 top-0 z-50"
                style={{
                    background: "rgb(var(--canvas) / 0.78)",
                    backdropFilter: "blur(24px) saturate(160%)",
                    WebkitBackdropFilter: "blur(24px) saturate(160%)",
                    borderBottom: "1px solid rgb(var(--tint) / 0.07)",
                }}
            >
                <div className="mx-auto flex h-16 max-w-[1720px] items-center justify-between gap-3 px-4 sm:px-8 lg:px-12">
                    <Link href="/" className="flex items-center gap-2.5" aria-label="ScalePods Sales OS home">
                        <Logo size={34} />
                    </Link>

                    <nav className="hidden items-center gap-7 md:flex">
                        {NAV.map((item) => {
                            const active = pathname === item.href || (item.href !== "/#features" && pathname.startsWith(item.href));
                            return (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    className="text-[13px] font-medium transition-colors hover:text-fg"
                                    style={{ color: active ? "rgb(var(--fg))" : "rgb(var(--fg-3))" }}
                                >
                                    {item.label}
                                </Link>
                            );
                        })}
                    </nav>

                    <div className="flex items-center gap-2">
                        <ThemeToggle compact />
                        <Link
                            href="/#login-form"
                            className="hidden rounded-lg px-3 py-2 text-[13px] font-medium transition-colors hover:text-fg sm:block"
                            style={{ color: "rgb(var(--fg-3))" }}
                        >
                            Sign in
                        </Link>
                        <Link
                            href="/#login-form"
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-[13px] font-semibold text-white max-[419px]:hidden transition-all hover:opacity-90 active:scale-[0.98]"
                            style={{ background: BLUE }}
                        >
                            Get started <ArrowRight size={14} />
                        </Link>
                        <button
                            type="button"
                            onClick={() => setMenuOpen((v) => !v)}
                            aria-label={menuOpen ? "Close menu" : "Open menu"}
                            className="flex h-9 w-9 items-center justify-center rounded-lg md:hidden"
                            style={{ background: "rgb(var(--tint) / 0.05)", border: "1px solid rgb(var(--tint) / 0.1)" }}
                        >
                            {menuOpen ? <X size={17} /> : <Menu size={17} />}
                        </button>
                    </div>
                </div>

                {menuOpen && (
                    <nav
                        className="border-t px-4 py-3 md:hidden"
                        style={{ borderColor: "rgb(var(--tint) / 0.06)", background: "rgb(var(--canvas) / 0.96)" }}
                    >
                        <div className="mx-auto flex max-w-[1720px] flex-col">
                            {NAV.map((item) => (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    onClick={() => setMenuOpen(false)}
                                    className="rounded-lg px-3 py-2.5 text-[14px]"
                                    style={{ color: "rgb(var(--fg-3))" }}
                                >
                                    {item.label}
                                </Link>
                            ))}
                            <Link href="/#login-form" onClick={() => setMenuOpen(false)} className="rounded-lg px-3 py-2.5 text-[14px] font-medium text-brand sm:hidden">
                                Sign in or get started
                            </Link>
                        </div>
                    </nav>
                )}
            </header>

            <main className="relative pt-16">{children}</main>

            <footer className="border-t px-4 py-12 sm:px-8 lg:px-12" style={{ borderColor: "rgb(var(--tint) / 0.06)", background: "rgb(var(--canvas))" }}>
                <div className="mx-auto grid max-w-[1720px] gap-10 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
                    <div>
                        <Logo size={30} />
                        <p className="mt-4 max-w-xs text-[12px] leading-relaxed" style={{ color: "rgb(var(--fg-3))" }}>
                            The sales engagement workspace for teams that live in email, WhatsApp and voice.
                        </p>
                        <div className="mt-4 inline-flex items-center gap-2 text-[11px]" style={{ color: GREEN }}>
                            <Check size={13} /> All systems operational
                        </div>
                    </div>
                    <FooterColumn title="Product" links={FOOTER_PRODUCT} />
                    <FooterColumn title="Resources" links={FOOTER_RESOURCES} />
                    <div>
                        <div className="mb-3 text-[11px] font-medium text-fg-2">Get in touch</div>
                        <a
                            href="mailto:support@scalepods.co"
                            className="text-[12px] transition-colors hover:text-fg"
                            style={{ color: "rgb(var(--fg-3))" }}
                        >
                            support@scalepods.co
                        </a>
                        <p className="mt-2 text-[11px]" style={{ color: "rgb(var(--fg-3))" }}>
                            Mon–Fri · 9:00–18:00 GST
                        </p>
                    </div>
                </div>
                <FooterLegal />
                <div
                    className="mx-auto mt-10 flex max-w-[1720px] flex-col gap-2 border-t pt-6 text-[11px] sm:flex-row sm:items-center sm:justify-between"
                    style={{ borderColor: "rgb(var(--tint) / 0.06)", color: "rgb(var(--fg-3))" }}
                >
                    <span>© 2026 ScalePods. Sales outreach, simplified.</span>
                    <span>Built for modern revenue teams.</span>
                </div>
            </footer>
        </div>
    );
}

function FooterColumn({ title, links }: { title: string; links: { label: string; href: string }[] }) {
    return (
        <div>
            <div className="mb-3 text-[11px] font-medium text-fg-2">{title}</div>
            <div className="flex flex-col gap-2">
                {links.map((link) => (
                    <Link
                        key={link.href}
                        href={link.href}
                        className="w-fit text-[12px] transition-colors hover:text-fg"
                        style={{ color: "rgb(var(--fg-3))" }}
                    >
                        {link.label}
                    </Link>
                ))}
            </div>
        </div>
    );
}
