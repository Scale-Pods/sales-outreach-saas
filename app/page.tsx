"use client";

import type { CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import { Logo, LogoMark } from "@/components/brand/logo";
import {
    ArrowRight,
    ArrowUpRight,
    BarChart3,
    Check,
    Sparkles,
} from "lucide-react";
import { FaEnvelope, FaPhoneAlt, FaRobot, FaWhatsapp } from "react-icons/fa";
import { AuthForms } from "@/components/auth/auth-forms";

const BLUE = "#0066FF";
const GREEN = "#00C48C";

/** The wordmark sits in a wide band inside the square AVIF canvas. */

const channels = [
    { label: "Email", icon: FaEnvelope, color: BLUE },
    { label: "WhatsApp", icon: FaWhatsapp, color: GREEN },
    { label: "Voice", icon: FaPhoneAlt, color: "#38BDF8" },
    { label: "AI follow-ups", icon: FaRobot, color: "#A78BFA" },
];

const features = [
    {
        icon: FaEnvelope,
        color: BLUE,
        tag: "01 / EMAIL",
        title: "Cold email that lands",
        description:
            "Connect Gmail and SMTP inboxes, run multi-step campaigns with sub-sequences, track opens and clicks, and handle every reply in one AI-sorted Unibox with a built-in sales CRM.",
    },
    {
        icon: FaWhatsapp,
        color: GREEN,
        tag: "02 / WHATSAPP · SOON",
        title: "Conversations that convert",
        description:
            "Coming soon: reach opted-in leads on WhatsApp and manage every reply next to your email and call results.",
    },
    {
        icon: FaPhoneAlt,
        color: "#38BDF8",
        tag: "03 / VOICE",
        title: "AI agents that call",
        description:
            "Build an AI voice agent on your own knowledge base, call lead lists on a schedule, and get every call recorded, transcribed and scored for interest.",
    },
    {
        icon: FaRobot,
        color: "#A78BFA",
        tag: "04 / AUTOMATION",
        title: "AI that works the pipeline",
        description:
            "AI reply drafts, reply triage, deliverability checks and call analysis keep every lead moving, with alerts the moment someone is interested.",
    },
];


function FooterLinks({ title, links }: { title: string; links: { label: string; href: string }[] }) {
    return (
        <div>
            <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/60">{title}</div>
            <div className="flex flex-col gap-2">
                {links.map((link) => (
                    <Link
                        key={link.href}
                        href={link.href}
                        className="w-fit text-[11px] transition-colors hover:text-white"
                        style={{ color: "rgba(235,238,245,0.40)" }}
                    >
                        {link.label}
                    </Link>
                ))}
            </div>
        </div>
    );
}

export default function LandingPage() {
    const scrollTo = (id: string) =>
        document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

    return (
        <div className="min-h-screen overflow-x-hidden text-white" style={{ background: "#08090C" }}>
            {/* Ambient grid + glows */}
            <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
                <div
                    style={{
                        position: "absolute",
                        top: -220,
                        left: "50%",
                        transform: "translateX(-50%)",
                        width: 1000,
                        height: 560,
                        background: "radial-gradient(ellipse, rgba(0,102,255,0.17) 0%, transparent 68%)",
                    }}
                />
                <div
                    style={{
                        position: "absolute",
                        right: "-12%",
                        bottom: "-18%",
                        width: 640,
                        height: 520,
                        background: "radial-gradient(ellipse, rgba(0,196,140,0.10) 0%, transparent 70%)",
                    }}
                />
                <div
                    style={{
                        position: "absolute",
                        inset: 0,
                        backgroundImage:
                            "linear-gradient(rgba(255,255,255,0.022) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.022) 1px, transparent 1px)",
                        backgroundSize: "64px 64px",
                        WebkitMaskImage: "radial-gradient(ellipse 75% 55% at 50% 0%, #000 0%, transparent 100%)",
                        maskImage: "radial-gradient(ellipse 75% 55% at 50% 0%, #000 0%, transparent 100%)",
                    }}
                />
            </div>

            {/* Header */}
            <header
                className="fixed inset-x-0 top-0 z-50"
                style={{
                    background: "rgba(8,9,12,0.72)",
                    backdropFilter: "blur(24px) saturate(160%)",
                    WebkitBackdropFilter: "blur(24px) saturate(160%)",
                    borderBottom: "1px solid rgba(255,255,255,0.07)",
                }}
            >
                <div className="mx-auto flex h-16 max-w-[1720px] items-center justify-between gap-3 px-4 sm:px-8 lg:px-12">
                    <button onClick={() => scrollTo("top")} className="flex items-center gap-2.5" aria-label="ScalePods Sales OS home">
                        <Logo size={34} />
                    </button>

                    <nav className="hidden items-center gap-6 md:flex">
                        <button
                            onClick={() => scrollTo("features")}
                            className="text-[13px] font-medium transition-colors hover:text-white"
                            style={{ color: "rgba(255,255,255,0.55)" }}
                        >
                            Platform
                        </button>
                        <button
                            onClick={() => scrollTo("channels")}
                            className="text-[13px] font-medium transition-colors hover:text-white"
                            style={{ color: "rgba(255,255,255,0.55)" }}
                        >
                            Channels
                        </button>
                        <Link href="/pricing" className="text-[13px] font-medium transition-colors hover:text-white" style={{ color: "rgba(255,255,255,0.55)" }}>
                            Pricing
                        </Link>
                        <Link href="/docs" className="text-[13px] font-medium transition-colors hover:text-white" style={{ color: "rgba(255,255,255,0.55)" }}>
                            Docs
                        </Link>
                    </nav>

                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => scrollTo("login-form")}
                            className="hidden rounded-lg px-3 py-2 text-[13px] font-medium transition-colors hover:text-white sm:block"
                            style={{ color: "rgba(255,255,255,0.60)" }}
                        >
                            Sign in
                        </button>
                        <button
                            onClick={() => scrollTo("login-form")}
                            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-semibold text-white transition-all hover:opacity-90 active:scale-[0.98]"
                            style={{ background: BLUE, boxShadow: "0 4px 16px rgba(0,102,255,0.32)" }}
                        >
                            Get started <ArrowRight size={14} />
                        </button>
                    </div>
                </div>
            </header>

            {/* Hero */}
            <section id="top" className="relative mx-auto grid max-w-[1720px] grid-cols-1 items-center gap-12 px-4 pb-16 pt-28 sm:px-8 lg:px-12 lg:min-h-screen lg:grid-cols-[1.05fr_minmax(400px,0.95fr)] lg:gap-16 lg:pb-20 lg:pt-24">
                <div className="flex flex-col text-center lg:text-left">
                    <div
                        className="mb-6 inline-flex w-fit items-center gap-2 self-center rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] lg:self-start"
                        style={{
                            color: "#8FC5FF",
                            background: "rgba(0,102,255,0.10)",
                            border: "1px solid rgba(0,102,255,0.22)",
                        }}
                    >
                        <Sparkles size={13} /> AI sales engagement platform
                    </div>

                    <h1 className="text-[34px] font-semibold leading-[1.08] tracking-[-0.04em] sm:text-[52px] lg:text-[58px] xl:text-[64px]">
                        <span className="block">ScalePods</span>
                        <span
                            className="block bg-gradient-to-r from-[#4D9FFF] via-[#7CB8FF] to-[#00C48C] bg-clip-text text-transparent"
                        >
                            Sales OS
                        </span>
                        <span className="mt-2 block text-[22px] font-normal leading-snug tracking-[-0.025em] text-white/70 sm:text-[28px] lg:text-[26px]">
                            Sales outreach that never goes quiet.
                        </span>
                    </h1>

                    <p
                        className="mx-auto mt-6 max-w-xl text-[15px] leading-relaxed sm:text-[17px] lg:mx-0"
                        style={{ color: "rgba(235,238,245,0.55)" }}
                    >
                        Run email, WhatsApp and AI voice sequences from one fast workspace. Capture leads, follow up at the right moment, and keep every deal moving.
                    </p>

                    {/* Feature chips */}
                    <div className="mt-7 flex flex-wrap justify-center gap-2 lg:justify-start">
                        {channels.map(({ label, icon: Icon, color }) => (
                            <div
                                key={label}
                                className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-medium text-white/80"
                                style={{
                                    background: "rgba(255,255,255,0.04)",
                                    border: "1px solid rgba(255,255,255,0.09)",
                                }}
                            >
                                <span
                                    className="flex h-5 w-5 items-center justify-center rounded-md"
                                    style={{ background: `${color}1F`, color }}
                                >
                                    <Icon size={12} />
                                </span>
                                {label}
                            </div>
                        ))}
                    </div>

                    <div className="mt-9 flex flex-wrap items-center justify-center gap-3 lg:justify-start">
                        <button
                            onClick={() => scrollTo("login-form")}
                            className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-white transition-all hover:opacity-90 active:scale-[0.98]"
                            style={{ background: BLUE, boxShadow: "0 6px 22px rgba(0,102,255,0.30)" }}
                        >
                            Start your workspace <ArrowRight size={16} />
                        </button>
                        <button
                            onClick={() => scrollTo("features")}
                            className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-medium text-white/80 transition-colors hover:bg-white/[0.06] hover:text-white"
                            style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.10)" }}
                        >
                            Explore the platform <ArrowUpRight size={15} />
                        </button>
                    </div>

                    <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12px] lg:justify-start" style={{ color: "rgba(235,238,245,0.38)" }}>
                        {["Email + AI voice in one workspace", "AI reply copilot & call analysis", "Live performance analytics"].map((item) => (
                            <span key={item} className="inline-flex items-center gap-1.5">
                                <Check size={13} style={{ color: GREEN }} /> {item}
                            </span>
                        ))}
                    </div>
                </div>

                {/* Login card */}
                <div id="login-form" className="mx-auto w-full max-w-[460px] min-w-0 scroll-mt-24">
                    <div
                        className="relative overflow-hidden rounded-3xl"
                        style={{
                            background: "rgba(16,18,23,0.92)",
                            border: "1px solid rgba(255,255,255,0.09)",
                            boxShadow: "0 2px 8px rgba(0,0,0,0.30), 0 32px 80px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.07)",
                            backdropFilter: "blur(32px)",
                            WebkitBackdropFilter: "blur(32px)",
                        }}
                    >
                        <div
                            className="absolute inset-x-0 top-0 h-px"
                            style={{ background: `linear-gradient(90deg, transparent, ${BLUE}, transparent)` }}
                        />
                        <div
                            className="pointer-events-none absolute -top-24 left-1/2 h-40 w-64 -translate-x-1/2 rounded-full blur-[70px]"
                            style={{ background: "rgba(0,102,255,0.16)" }}
                        />
                        <div className="relative px-6 pb-8 pt-8 sm:px-9 sm:pb-10 sm:pt-9">
                            <div className="mb-7 flex justify-center">
                                <Logo size={44} />
                            </div>
                            <AuthForms defaultMode="login" />
                            <div
                                className="mt-7 flex items-center justify-center gap-2 border-t pt-5 text-[11px]"
                                style={{ borderColor: "rgba(255,255,255,0.07)", color: "rgba(235,238,245,0.35)" }}
                            >
                                <span className="h-1.5 w-1.5 rounded-full" style={{ background: GREEN }} />
                                Secure demo workspace · No setup required
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            {/* Platform / channels */}
            <section id="features" className="relative border-t px-4 py-20 sm:px-8 lg:px-12 sm:py-24" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                <div className="mx-auto max-w-[1720px]">
                    <div id="channels" className="mb-10 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                        <div>
                            <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: GREEN }}>
                                <BarChart3 size={13} /> One place for every conversation
                            </div>
                            <h2 className="text-[28px] font-semibold tracking-[-0.035em] sm:text-[36px]">
                                Built for modern sales teams
                            </h2>
                        </div>
                        <p className="max-w-sm text-[14px] leading-relaxed" style={{ color: "rgba(235,238,245,0.45)" }}>
                            Swap disconnected tools for a single outreach engine with shared leads, sequences and reporting.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        {features.map(({ icon: Icon, color, tag, title, description }) => (
                            <div
                                key={title}
                                className="group relative overflow-hidden rounded-2xl p-5 transition-transform duration-300 hover:-translate-y-1"
                                style={{
                                    background: "rgba(255,255,255,0.035)",
                                    border: "1px solid rgba(255,255,255,0.08)",
                                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
                                }}
                            >
                                <div
                                    className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full opacity-20 blur-3xl transition-opacity group-hover:opacity-40"
                                    style={{ background: color }}
                                />
                                <div
                                    className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl"
                                    style={{ background: `${color}1A`, color, border: `1px solid ${color}33` }}
                                >
                                    <Icon size={19} />
                                </div>
                                <div className="mb-2 text-[10px] font-semibold tracking-[0.14em]" style={{ color }}>
                                    {tag}
                                </div>
                                <h3 className="mb-2 text-[16px] font-semibold tracking-[-0.02em]">{title}</h3>
                                <p className="text-[13px] leading-relaxed" style={{ color: "rgba(235,238,245,0.45)" }}>
                                    {description}
                                </p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* Footer */}
            <footer className="border-t px-4 py-12 sm:px-8 lg:px-12" style={{ borderColor: "rgba(255,255,255,0.06)", background: "#08090C" }}>
                <div className="mx-auto grid max-w-[1720px] gap-8 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                        <Logo size={30} />
                        <p className="mt-3 max-w-[220px] text-[11px] leading-relaxed" style={{ color: "rgba(235,238,245,0.34)" }}>
                            Sales outreach that never goes quiet.
                        </p>
                    </div>
                    <FooterLinks title="Product" links={[
                        { label: "Platform", href: "#features" },
                        { label: "Pricing", href: "/pricing" },
                        { label: "Documentation", href: "/docs" },
                    ]} />
                    <FooterLinks title="Resources" links={[
                        { label: "Help center", href: "/help" },
                        { label: "Security", href: "/security" },
                        { label: "Privacy", href: "/privacy" },
                        { label: "Privacy center", href: "/privacy-center" },
                        { label: "Terms", href: "/terms" },
                        { label: "Refund policy", href: "/refund-policy" },
                        { label: "Contact", href: "/contact" },
                    ]} />
                    <div>
                        <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/60">Contact</div>
                        <a href="mailto:support@scalepods.co" className="text-[11px] transition-colors hover:text-white" style={{ color: "rgba(235,238,245,0.40)" }}>
                            support@scalepods.co
                        </a>
                        <div className="mt-3 inline-flex items-center gap-1.5 text-[10px]" style={{ color: GREEN }}>
                            <span className="h-1.5 w-1.5 rounded-full" style={{ background: GREEN }} /> All systems operational
                        </div>
                    </div>
                </div>
                <div className="mx-auto mt-10 max-w-[1720px] border-t pt-6 text-center text-[11px]" style={{ borderColor: "rgba(255,255,255,0.06)", color: "rgba(235,238,245,0.30)" }}>
                    © 2026 ScalePods. Sales outreach, simplified.
                </div>
            </footer>
        </div>
    );
}
