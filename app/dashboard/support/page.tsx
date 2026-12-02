"use client";

import { useState } from "react";
import type { CSSProperties } from "react";
import Link from "next/link";
import {
    ArrowRight,
    ArrowUpRight,
    BookOpen,
    CreditCard,
    LifeBuoy,
    PlugZap,
    Rocket,
    Search,
    Wrench,
    X,
} from "lucide-react";
import { FaEnvelope } from "react-icons/fa";
import type { LucideIcon } from "lucide-react";
import { MyTickets } from "@/components/support/my-tickets";

const BLUE = "#0066FF";
const GREEN = "#00C48C";

type HelpCard = {
    title: string;
    description: string;
    href: string;
    icon: LucideIcon;
    color: string;
    tag: string;
    keywords: string;
};

const HELP_CARDS: HelpCard[] = [
    {
        title: "Getting started",
        description: "Set up your workspace, connect a channel and send your first campaign.",
        href: "/docs",
        icon: Rocket,
        color: BLUE,
        tag: "GUIDES",
        keywords: "setup onboarding first campaign account login workspace email whatsapp voice",
    },
    {
        title: "Integrations",
        description: "Connect email, WhatsApp, voice and your CRM without writing any code.",
        href: "/docs",
        icon: PlugZap,
        color: GREEN,
        tag: "SETUP",
        keywords: "integrations api webhook meta google workspace vapi maqsam crm credentials channels",
    },
    {
        title: "Billing",
        description: "Plans, invoices, usage limits and everything about your subscription.",
        href: "/pricing",
        icon: CreditCard,
        color: "#A78BFA",
        tag: "ACCOUNT",
        keywords: "billing invoice payment plan pricing growth upgrade seats renewal card refund",
    },
    {
        title: "Troubleshooting",
        description: "Check your Vapi and Twilio connection, phone numbers and agents.",
        href: "/dashboard/voice/setup#setup",
        icon: Wrench,
        color: "#38BDF8",
        tag: "STATUS",
        keywords: "troubleshooting status outage down error delayed delivery bounces latency broken",
    },
];

const cardSurface: CSSProperties = {
    background: "#101319",
    border: "1px solid rgba(255,255,255,0.08)",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.03)",
};

export default function SupportPage() {
    const [query, setQuery] = useState("");

    const normalizedQuery = query.trim().toLowerCase();
    const visibleCards = HELP_CARDS.filter((card) => {
        if (!normalizedQuery) return true;
        return `${card.title} ${card.description} ${card.keywords}`.toLowerCase().includes(normalizedQuery);
    });

    return (
        <>
            {/* Hero + search */}
            <section className="relative mx-auto w-full max-w-6xl pb-10 pt-2">
                <div className="mx-auto max-w-2xl text-center">
                    <div
                        className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]"
                        style={{
                            color: "#8FC5FF",
                            background: "rgba(0,102,255,0.10)",
                            border: "1px solid rgba(0,102,255,0.22)",
                        }}
                    >
                        <LifeBuoy size={13} /> ScalePods help center
                    </div>

                    <h1 className="mt-5 text-[34px] font-semibold leading-[1.1] tracking-[-0.04em] sm:text-[48px]">
                        How can we help?
                    </h1>
                    <p className="mx-auto mt-3 max-w-xl text-[13px] leading-relaxed sm:text-[14px]" style={{ color: "rgba(235,238,245,0.50)" }}>
                        Find an answer in our guides, check system status, or open a ticket and talk to a real person.
                    </p>

                    <div className="relative mx-auto mt-7 max-w-xl">
                        <Search
                            size={17}
                            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2"
                            style={{ color: "rgba(235,238,245,0.38)" }}
                        />
                        <input
                            type="search"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder="Search billing, integrations, troubleshooting…"
                            aria-label="Search help topics"
                            className="h-12 w-full rounded-xl border border-white/[0.10] bg-[#101319] pl-11 pr-11 text-[13px] text-white outline-none transition-colors placeholder:text-white/25 focus:border-[#0066FF]"
                        />
                        {query && (
                            <button
                                type="button"
                                onClick={() => setQuery("")}
                                aria-label="Clear search"
                                className="absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg transition-colors hover:bg-white/[0.08]"
                                style={{ color: "rgba(235,238,245,0.45)" }}
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>
                    <p className="mt-3 text-[11px]" style={{ color: "rgba(235,238,245,0.28)" }}>
                        Popular: billing, WhatsApp, invoices, API, status
                    </p>
                </div>

                {/* Quick help cards */}
                <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {visibleCards.map((card) => {
                        const Icon = card.icon;
                        return (
                            <Link
                                key={card.title}
                                href={card.href}
                                className="group flex flex-col rounded-2xl p-5 transition-transform duration-200 hover:-translate-y-1"
                                style={cardSurface}
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <span
                                        className="flex h-10 w-10 items-center justify-center rounded-xl"
                                        style={{ background: `${card.color}18`, color: card.color, border: `1px solid ${card.color}30` }}
                                    >
                                        <Icon size={19} />
                                    </span>
                                    <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", color: "rgba(235,238,245,0.28)" }}>
                                        {card.tag}
                                    </span>
                                </div>
                                <h2 className="mt-4 text-[14px] font-semibold text-white">{card.title}</h2>
                                <p className="mt-1.5 flex-1 text-[12px] leading-relaxed" style={{ color: "rgba(235,238,245,0.44)" }}>
                                    {card.description}
                                </p>
                                <span className="mt-4 inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors group-hover:text-white" style={{ color: card.color }}>
                                    Explore <ArrowUpRight size={13} className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                                </span>
                            </Link>
                        );
                    })}
                </div>

                {visibleCards.length === 0 && (
                    <div className="mt-6 rounded-2xl px-5 py-8 text-center" style={cardSurface}>
                        <BookOpen size={20} className="mx-auto" style={{ color: "rgba(235,238,245,0.35)" }} />
                        <p className="mt-2 text-[13px] text-white">No guide matched “{query.trim()}”</p>
                        <p className="mt-1 text-[11px]" style={{ color: "rgba(235,238,245,0.38)" }}>
                            Try a different term, or open a ticket below and we&apos;ll point you in the right direction.
                        </p>
                    </div>
                )}

                {/* Direct contact strip */}
                <div
                    className="mt-6 flex flex-col gap-3 rounded-2xl px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                    style={{ background: "rgba(0,102,255,0.06)", border: "1px solid rgba(0,102,255,0.18)" }}
                >
                    <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ background: "rgba(0,102,255,0.14)", color: "#8FC5FF" }}>
                            <FaEnvelope size={16} />
                        </span>
                        <div>
                            <p className="text-[13px] font-semibold text-white">Prefer email?</p>
                            <a href="mailto:support@scalepods.co" className="text-[12px] transition-colors hover:text-white" style={{ color: "#8FC5FF" }}>
                                support@scalepods.co
                            </a>
                        </div>
                    </div>
                    <Link
                        href="#new-ticket"
                        className="inline-flex w-fit items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12px] font-semibold text-white transition-opacity hover:opacity-90"
                        style={{ background: BLUE, boxShadow: "0 4px 16px rgba(0,102,255,0.28)" }}
                    >
                        Open a ticket <ArrowRight size={13} />
                    </Link>
                </div>
            </section>

            {/* Ticket center */}
            <section id="new-ticket" className="relative mx-auto max-w-7xl scroll-mt-20 px-4 pb-20 sm:px-6">
                <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: GREEN }}>
                            <LifeBuoy size={13} /> We&apos;re here to help
                        </div>
                        <p className="mt-1.5 text-[12px]" style={{ color: "rgba(235,238,245,0.42)" }}>
                            Tickets are saved to your workspace and e-mailed to our developer team.
                        </p>
                    </div>
                    <Link href="/docs" className="inline-flex w-fit items-center gap-1.5 text-[12px] font-medium transition-colors hover:text-white" style={{ color: "rgba(235,238,245,0.52)" }}>
                        Browse all documentation <ArrowUpRight size={13} />
                    </Link>
                </div>

                <MyTickets />
            </section>
        </>
    );
}
