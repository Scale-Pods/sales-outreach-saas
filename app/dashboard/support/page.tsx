"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
    Activity,
    ArrowRight,
    ArrowUpRight,
    BookOpen,
    ChevronRight,
    CreditCard,
    LifeBuoy,
    Mail,
    MessageCircleQuestion,
    Phone,
    Plus,
    Search,
    Settings,
    Sparkles,
    X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { MyTickets } from "@/components/support/my-tickets";
import { openHelp } from "@/components/support/open-help";
import { HELP_CATALOG_ARTICLES, HELP_CATALOG_COLLECTIONS } from "@/lib/help/catalog";
import { rankHelpDocs } from "@/lib/email/help-search";

/** Places in the app people most often need when they are stuck. */
const QUICK_LINKS: { title: string; description: string; href: string; icon: LucideIcon; tone: string }[] = [
    { title: "Email accounts", description: "Connect an inbox and run the DNS check", href: "/dashboard/email", icon: Mail, tone: "bg-brand/10 text-brand" },
    { title: "Voice setup", description: "Vapi, Twilio, numbers and agents", href: "/dashboard/voice/setup#setup", icon: Phone, tone: "bg-violet2/10 text-violet2" },
    { title: "Billing", description: "Plan, invoices and usage limits", href: "/dashboard/billing", icon: CreditCard, tone: "bg-warning/10 text-warning" },
    { title: "Settings", description: "Profile, team, notifications, webhooks", href: "/dashboard/settings", icon: Settings, tone: "bg-success/10 text-success" },
];

const POPULAR = ["spam", "Gmail", "campaign not sending", "replies", "WhatsApp template", "Twilio"];

export default function SupportPage() {
    const [query, setQuery] = useState("");
    const q = query.trim();

    const results = useMemo(() => (q ? rankHelpDocs(HELP_CATALOG_ARTICLES, q.toLowerCase()).slice(0, 8) : []), [q]);
    const collections = useMemo(
        () =>
            HELP_CATALOG_COLLECTIONS.map((c) => ({ ...c, articles: HELP_CATALOG_ARTICLES.filter((a) => a.collectionId === c.id) })).filter(
                (c) => c.articles.length > 0,
            ),
        [],
    );

    return (
        <div className="mx-auto w-full max-w-6xl space-y-6 pb-16">
            {/* Header */}
            <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                        <LifeBuoy size={20} />
                    </span>
                    <div className="min-w-0">
                        <h1 className="text-[18px] font-semibold tracking-tight text-fg">Help &amp; support</h1>
                        <p className="mt-0.5 text-[12.5px] leading-relaxed text-fg-3">
                            Search the guides, ask ScalePods AI, or open a ticket and a developer answers here.
                        </p>
                    </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                        type="button"
                        onClick={() => openHelp({ tab: "chat" })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12.5px] font-medium text-fg transition-colors hover:border-tint/[0.18]"
                    >
                        <Sparkles size={14} className="text-brand" /> Ask ScalePods AI
                    </button>
                    <button
                        type="button"
                        onClick={() => openHelp({ tab: "ticket" })}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-solid px-3 py-2 text-[12.5px] font-semibold text-white transition-colors hover:bg-brand-solid-hover"
                    >
                        <Plus size={14} /> New ticket
                    </button>
                </div>
            </div>

            {/* Search the help center */}
            <section className="rounded-xl border border-line bg-surface p-5">
                <div className="relative">
                    <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-3" />
                    <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search the help center, e.g. emails going to spam, connect Gmail"
                        aria-label="Search help articles"
                        className="h-11 w-full rounded-lg border border-line bg-surface-2 pl-10 pr-10 text-[13px] text-fg outline-none transition-colors placeholder:text-fg-4 focus:border-brand focus:ring-2 focus:ring-brand/20"
                    />
                    {query && (
                        <button
                            type="button"
                            onClick={() => setQuery("")}
                            aria-label="Clear search"
                            className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-tint/[0.08] hover:text-fg"
                        >
                            <X size={14} />
                        </button>
                    )}
                </div>

                {!q ? (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11.5px] text-fg-3">
                        <span>Popular:</span>
                        {POPULAR.map((p) => (
                            <button
                                key={p}
                                type="button"
                                onClick={() => setQuery(p)}
                                className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-fg-2 transition-colors hover:border-brand/40 hover:text-brand"
                            >
                                {p}
                            </button>
                        ))}
                    </div>
                ) : results.length === 0 ? (
                    <div className="mt-4 rounded-lg border border-dashed border-line px-4 py-6 text-center">
                        <BookOpen size={18} className="mx-auto text-fg-3" />
                        <p className="mt-2 text-[13px] text-fg">No guide matched &ldquo;{q}&rdquo;</p>
                        <p className="mt-1 text-[12px] text-fg-3">Try simpler words, ask ScalePods AI, or open a ticket below.</p>
                    </div>
                ) : (
                    <ul className="mt-4 divide-y divide-line overflow-hidden rounded-lg border border-line">
                        {results.map((a) => (
                            <li key={a.slug}>
                                <Link href={`/help/${a.slug}`} className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-surface-2">
                                    <div className="min-w-0">
                                        <p className="text-[11px] font-medium text-brand">{a.collection}</p>
                                        <p className="mt-0.5 truncate text-[13px] font-semibold text-fg">{a.title}</p>
                                        <p className="mt-0.5 line-clamp-1 text-[12px] text-fg-3">{a.summary}</p>
                                    </div>
                                    <ChevronRight size={15} className="shrink-0 text-fg-3" />
                                </Link>
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            {/* Quick links into the app */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {QUICK_LINKS.map((l) => {
                    const Icon = l.icon;
                    return (
                        <Link
                            key={l.title}
                            href={l.href}
                            className="group flex items-start gap-3 rounded-xl border border-line bg-surface p-4 transition-colors hover:border-tint/[0.18] hover:bg-surface-2"
                        >
                            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${l.tone}`}>
                                <Icon size={17} />
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1 text-[13px] font-semibold text-fg">
                                    {l.title}
                                    <ArrowRight size={13} className="text-fg-4 transition-transform group-hover:translate-x-0.5 group-hover:text-fg-2" />
                                </span>
                                <span className="mt-0.5 block text-[12px] leading-relaxed text-fg-3">{l.description}</span>
                            </span>
                        </Link>
                    );
                })}
            </div>

            {/* Guides by topic, from the help center */}
            <section className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                        <h2 className="text-[15px] font-semibold text-fg">Guides by topic</h2>
                        <p className="text-[12px] text-fg-3">Step-by-step articles from the ScalePods help center.</p>
                    </div>
                    <Link href="/help" className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline">
                        Open the full help center <ArrowUpRight size={13} />
                    </Link>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {collections.map((c) => (
                        <div key={c.id} className="flex flex-col rounded-xl border border-line bg-surface">
                            <div className="flex items-start gap-3 border-b border-line px-4 py-3.5">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                                    <BookOpen size={15} />
                                </span>
                                <div className="min-w-0">
                                    <h3 className="text-[13px] font-semibold text-fg">{c.title}</h3>
                                    <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-fg-3">{c.description}</p>
                                </div>
                            </div>
                            <ul className="flex-1 py-1">
                                {c.articles.slice(0, 3).map((a) => (
                                    <li key={a.slug}>
                                        <Link href={`/help/${a.slug}`} className="flex items-center justify-between gap-3 px-4 py-2 text-[12.5px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg">
                                            <span className="truncate">{a.title}</span>
                                            <ChevronRight size={13} className="shrink-0 text-fg-4" />
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                            <Link href={`/help#${c.id}`} className="border-t border-line px-4 py-2.5 text-[11.5px] font-medium text-fg-3 transition-colors hover:text-brand">
                                {c.articles.length > 3 ? `All ${c.articles.length} guides` : "Open in help center"}
                            </Link>
                        </div>
                    ))}
                </div>
            </section>

            {/* Contact */}
            <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                        <MessageCircleQuestion size={17} />
                    </span>
                    <div>
                        <p className="text-[13px] font-semibold text-fg">Still stuck?</p>
                        <p className="text-[12px] text-fg-3">
                            Email{" "}
                            <a href="mailto:support@scalepods.co" className="font-medium text-brand hover:underline">
                                support@scalepods.co
                            </a>{" "}
                            or check{" "}
                            <Link href="/status" className="inline-flex items-center gap-0.5 font-medium text-brand hover:underline">
                                <Activity size={12} /> system status
                            </Link>
                            .
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => openHelp({ tab: "ticket" })}
                    className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12.5px] font-medium text-fg transition-colors hover:border-tint/[0.18]"
                >
                    Open a ticket <ArrowRight size={13} />
                </button>
            </div>

            {/* Tickets */}
            <section id="new-ticket" className="scroll-mt-20 rounded-xl border border-line bg-surface p-5">
                <MyTickets />
            </section>
        </div>
    );
}
