"use client";

import Image from "next/image";
import Link from "next/link";
import { Logo, LogoMark } from "@/components/brand/logo";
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
    { label: "Privacy policy", href: "/privacy" },
    { label: "Terms of service", href: "/terms" },
    { label: "Refund policy", href: "/refund-policy" },
    { label: "Contact us", href: "/contact" },
];


export function PublicShell({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const [menuOpen, setMenuOpen] = useState(false);

    return (
        <div className="relative min-h-screen overflow-x-hidden text-white" style={{ background: "#08090C" }}>
            <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
                <div
                    style={{
                        position: "absolute",
                        top: -240,
                        left: "50%",
                        transform: "translateX(-50%)",
                        width: 1100,
                        height: 600,
                        background: "radial-gradient(ellipse, rgba(0,102,255,0.13) 0%, transparent 68%)",
                    }}
                />
                <div
                    style={{
                        position: "absolute",
                        right: "-14%",
                        bottom: "-20%",
                        width: 680,
                        height: 560,
                        background: "radial-gradient(ellipse, rgba(0,196,140,0.08) 0%, transparent 70%)",
                    }}
                />
                <div
                    style={{
                        position: "absolute",
                        inset: 0,
                        backgroundImage:
                            "linear-gradient(rgba(255,255,255,0.018) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.018) 1px, transparent 1px)",
                        backgroundSize: "64px 64px",
                        WebkitMaskImage: "radial-gradient(ellipse 75% 55% at 50% 0%, #000 0%, transparent 100%)",
                        maskImage: "radial-gradient(ellipse 75% 55% at 50% 0%, #000 0%, transparent 100%)",
                    }}
                />
            </div>

            <header
                className="fixed inset-x-0 top-0 z-50"
                style={{
                    background: "rgba(8,9,12,0.78)",
                    backdropFilter: "blur(24px) saturate(160%)",
                    WebkitBackdropFilter: "blur(24px) saturate(160%)",
                    borderBottom: "1px solid rgba(255,255,255,0.07)",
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
                                    className="text-[13px] font-medium transition-colors hover:text-white"
                                    style={{ color: active ? "#FFFFFF" : "rgba(255,255,255,0.55)" }}
                                >
                                    {item.label}
                                </Link>
                            );
                        })}
                    </nav>

                    <div className="flex items-center gap-2">
                        <Link
                            href="/#login-form"
                            className="hidden rounded-lg px-3 py-2 text-[13px] font-medium transition-colors hover:text-white sm:block"
                            style={{ color: "rgba(255,255,255,0.60)" }}
                        >
                            Sign in
                        </Link>
                        <Link
                            href="/#login-form"
                            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-semibold text-white transition-all hover:opacity-90 active:scale-[0.98]"
                            style={{ background: BLUE, boxShadow: "0 4px 16px rgba(0,102,255,0.32)" }}
                        >
                            Get started <ArrowRight size={14} />
                        </Link>
                        <button
                            type="button"
                            onClick={() => setMenuOpen((v) => !v)}
                            aria-label={menuOpen ? "Close menu" : "Open menu"}
                            className="flex h-9 w-9 items-center justify-center rounded-lg md:hidden"
                            style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.10)" }}
                        >
                            {menuOpen ? <X size={17} /> : <Menu size={17} />}
                        </button>
                    </div>
                </div>

                {menuOpen && (
                    <nav
                        className="border-t px-4 py-3 md:hidden"
                        style={{ borderColor: "rgba(255,255,255,0.06)", background: "rgba(8,9,12,0.96)" }}
                    >
                        <div className="mx-auto flex max-w-[1720px] flex-col">
                            {NAV.map((item) => (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    onClick={() => setMenuOpen(false)}
                                    className="rounded-lg px-3 py-2.5 text-[14px]"
                                    style={{ color: "rgba(255,255,255,0.68)" }}
                                >
                                    {item.label}
                                </Link>
                            ))}
                        </div>
                    </nav>
                )}
            </header>

            <main className="relative pt-16">{children}</main>

            <footer className="border-t px-4 py-12 sm:px-8 lg:px-12" style={{ borderColor: "rgba(255,255,255,0.06)", background: "#08090C" }}>
                <div className="mx-auto grid max-w-[1720px] gap-10 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
                    <div>
                        <Logo size={30} />
                        <p className="mt-4 max-w-xs text-[12px] leading-relaxed" style={{ color: "rgba(235,238,245,0.40)" }}>
                            The sales engagement workspace for teams that live in email, WhatsApp and voice.
                        </p>
                        <div className="mt-4 inline-flex items-center gap-2 text-[11px]" style={{ color: GREEN }}>
                            <Check size={13} /> All systems operational
                        </div>
                    </div>
                    <FooterColumn title="Product" links={FOOTER_PRODUCT} />
                    <FooterColumn title="Resources" links={FOOTER_RESOURCES} />
                    <div>
                        <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/70">Get in touch</div>
                        <a
                            href="mailto:support@scalepods.co"
                            className="text-[12px] transition-colors hover:text-white"
                            style={{ color: "rgba(235,238,245,0.45)" }}
                        >
                            support@scalepods.co
                        </a>
                        <p className="mt-2 text-[11px]" style={{ color: "rgba(235,238,245,0.30)" }}>
                            Mon–Fri · 9:00–18:00 GST
                        </p>
                    </div>
                </div>
                <div
                    className="mx-auto mt-10 flex max-w-[1720px] flex-col gap-2 border-t pt-6 text-[11px] sm:flex-row sm:items-center sm:justify-between"
                    style={{ borderColor: "rgba(255,255,255,0.06)", color: "rgba(235,238,245,0.30)" }}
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
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/70">{title}</div>
            <div className="flex flex-col gap-2">
                {links.map((link) => (
                    <Link
                        key={link.href}
                        href={link.href}
                        className="w-fit text-[12px] transition-colors hover:text-white"
                        style={{ color: "rgba(235,238,245,0.45)" }}
                    >
                        {link.label}
                    </Link>
                ))}
            </div>
        </div>
    );
}
