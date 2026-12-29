"use client";

import { useState } from "react";
import Image from "next/image";
import { BarChart3, LayoutDashboard, ListChecks, Mail, Send } from "lucide-react";

// screenshots of the real app filled with made-up sample data (public/product)
const SCREENS = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, path: "/dashboard", title: "Every channel on one screen", text: "Leads reached, real conversations and positive outcomes from calls and email, for any date range." },
    { id: "calls", label: "Call logs", icon: ListChecks, path: "/dashboard/voice/logs", title: "Know what happened on every call", text: "Outcome, sentiment, a short note, the transcript and the recording, filled in by your own AI model." },
    { id: "analytics", label: "Analytics", icon: BarChart3, path: "/dashboard/voice/analytics", title: "See which campaigns work", text: "Connection rate, sentiment and cost per campaign and per agent." },
    { id: "email-campaigns", label: "Email campaigns", icon: Send, path: "/dashboard/email?tab=campaigns", title: "Email sequences that run themselves", text: "Multi-step campaigns across your inboxes, with progress, open, click and reply rates for each one." },
    { id: "email-reports", label: "Email reports", icon: Mail, path: "/dashboard/email?tab=reports", title: "Measure every email you send", text: "Sends, replies, opens and opportunities for any date range, compared with the period before." },
] as const;

export function ProductTour() {
    const [id, setId] = useState<(typeof SCREENS)[number]["id"]>("dashboard");
    const screen = SCREENS.find((s) => s.id === id)!;
    return (
        <section id="product" className="border-t border-line px-4 py-20 sm:px-8 sm:py-24 lg:px-12">
            <div className="mx-auto max-w-[1180px]">
                <div className="mx-auto max-w-2xl text-center">
                    <h2 className="text-[28px] font-semibold tracking-[-0.035em] sm:text-[36px]">{screen.title}</h2>
                    <p className="mt-3 text-[15px] leading-relaxed text-fg-2">{screen.text}</p>
                </div>

                <div role="tablist" aria-label="Product screens" className="mx-auto mt-8 flex w-fit max-w-full gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1">
                    {SCREENS.map(({ id: key, label, icon: Icon }) => (
                        <button
                            key={key}
                            type="button"
                            role="tab"
                            aria-selected={id === key}
                            onClick={() => setId(key)}
                            className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-[13px] font-medium transition-colors ${id === key ? "bg-brand/10 text-brand" : "text-fg-2 hover:bg-tint/[0.05] hover:text-fg"}`}
                        >
                            <Icon size={15} /> {label}
                        </button>
                    ))}
                </div>

                <div className="mt-8 overflow-hidden rounded-2xl border border-line bg-surface" style={{ boxShadow: "var(--shadow-lg)" }}>
                    <div className="flex items-center gap-1.5 border-b border-line px-4 py-3">
                        <span className="h-2.5 w-2.5 rounded-full bg-tint/[0.15]" />
                        <span className="h-2.5 w-2.5 rounded-full bg-tint/[0.15]" />
                        <span className="h-2.5 w-2.5 rounded-full bg-tint/[0.15]" />
                        <span className="ml-3 truncate font-mono text-[11px] text-fg-3">{screen.path}</span>
                    </div>
                    {(["light", "dark"] as const).map((theme) => (
                        <Image
                            key={theme}
                            src={`/product/${screen.id}-${theme}.jpg`}
                            alt={`ScalePods ${screen.label.toLowerCase()} screen with sample data`}
                            width={2040}
                            height={1275}
                            sizes="(max-width: 1180px) 100vw, 1180px"
                            className={`h-auto w-full ${theme === "light" ? "dark:hidden" : "hidden dark:block"}`}
                        />
                    ))}
                </div>
                <p className="mt-3 text-center text-[12px] text-fg-3">Screens from the product, shown with sample data.</p>
            </div>
        </section>
    );
}

const STEPS = [
    { title: "Connect your accounts", text: "Add your inboxes, and your own calling provider and AI keys for voice. A guided setup takes you through each one." },
    { title: "Build the outreach", text: "Write email sequences or build a voice agent from a ready-made template and your own FAQs, then upload leads." },
    { title: "Follow the conversations", text: "Replies and calls come back scored, so your team talks to the interested people first." },
];

export function HowItWorks() {
    return (
        <section className="border-t border-line px-4 py-20 sm:px-8 lg:px-12">
            <div className="mx-auto max-w-[1180px]">
                <h2 className="text-center text-[28px] font-semibold tracking-[-0.035em] sm:text-[36px]">Live in three steps</h2>
                <ol className="mt-10 grid gap-4 md:grid-cols-3">
                    {STEPS.map((s, i) => (
                        <li key={s.title} className="glass rounded-2xl p-6">
                            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand/10 text-[13px] font-semibold text-brand">{i + 1}</span>
                            <h3 className="mt-4 text-[16px] font-semibold">{s.title}</h3>
                            <p className="mt-2 text-[13px] leading-relaxed text-fg-2">{s.text}</p>
                        </li>
                    ))}
                </ol>
            </div>
        </section>
    );
}
