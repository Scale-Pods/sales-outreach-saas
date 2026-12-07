"use client";

import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Logo } from "@/components/brand/logo";

/**
 * One look for every "something went wrong" screen: 404, crashed page, failed root layout.
 * Used by app/not-found.tsx, app/error.tsx, app/dashboard/error.tsx and app/dashboard/not-found.tsx.
 */
export type ErrorAction = { label: string; href?: string; onClick?: () => void; primary?: boolean; icon?: LucideIcon };
export type QuickLink = { label: string; href: string; hint?: string; icon?: LucideIcon };

export function ErrorScreen({
    code,
    tone = "blue",
    icon: Icon,
    eyebrow,
    title,
    message,
    actions,
    links,
    reference,
    details,
    fullScreen = true,
    footer,
}: {
    code?: string;
    tone?: "blue" | "red" | "amber";
    icon: LucideIcon;
    eyebrow: string;
    title: string;
    message: ReactNode;
    actions: ErrorAction[];
    links?: QuickLink[];
    /** short id the user can quote to support (Next.js error digest) */
    reference?: string;
    /** technical detail, collapsed by default */
    details?: string;
    fullScreen?: boolean;
    footer?: ReactNode;
}) {
    const color = tone === "red" ? "#F87171" : tone === "amber" ? "#FBBF24" : "#60A5FA";
    const card = (
        <div className="relative w-full max-w-[620px]">
            {code && (
                <p
                    aria-hidden
                    className="pointer-events-none absolute -top-[104px] left-1/2 -translate-x-1/2 select-none text-[120px] font-black leading-none tracking-[-0.06em] sm:-top-[136px] sm:text-[160px]"
                    style={{ background: `linear-gradient(180deg, ${color}66, ${color}08 90%)`, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" }}
                >
                    {code}
                </p>
            )}
            <div className="glass-strong sp-rise relative rounded-3xl p-7 sm:p-9">
                <span className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl" style={{ background: `${color}1F`, border: `1px solid ${color}55` }}>
                    <Icon size={22} className="text-white" />
                </span>
                <p className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color }}>
                    {eyebrow}
                </p>
                <h1 className="mt-2 text-[24px] font-semibold leading-tight tracking-[-0.02em] text-white sm:text-[28px]">{title}</h1>
                <div className="mt-3 text-[14px] leading-relaxed" style={{ color: "rgba(235,238,245,0.68)" }}>
                    {message}
                </div>

                <div className="mt-6 flex flex-wrap gap-2">
                    {actions.map((a) => {
                        const cls = a.primary ? "sp-btn sp-btn-primary" : "sp-btn sp-btn-secondary";
                        const body = (
                            <>
                                {a.icon && <a.icon size={15} />} {a.label}
                            </>
                        );
                        return a.href ? (
                            <Link key={a.label} href={a.href} className={cls}>
                                {body}
                            </Link>
                        ) : (
                            <button key={a.label} type="button" onClick={a.onClick} className={cls}>
                                {body}
                            </button>
                        );
                    })}
                </div>

                {links && links.length > 0 && (
                    <div className="mt-7 border-t pt-5" style={{ borderColor: "rgba(255,255,255,0.08)" }}>
                        <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/40">Popular places</p>
                        <div className="grid gap-2 sm:grid-cols-2">
                            {links.map((l) => (
                                <Link key={l.href} href={l.href} className="glass-inset glass-hover flex items-center gap-3 rounded-xl px-3.5 py-2.5">
                                    {l.icon && <l.icon size={15} className="shrink-0 text-white/60" />}
                                    <span className="min-w-0">
                                        <span className="block truncate text-[13px] font-medium text-white">{l.label}</span>
                                        {l.hint && <span className="block truncate text-[11.5px] text-white/45">{l.hint}</span>}
                                    </span>
                                </Link>
                            ))}
                        </div>
                    </div>
                )}

                {(reference || details) && <TechInfo reference={reference} details={details} />}
                {footer}
            </div>
        </div>
    );

    if (!fullScreen) return <div className="flex min-h-[70vh] items-center justify-center px-4 py-16">{card}</div>;
    return (
        <div className="app-canvas flex min-h-[100dvh] flex-col">
            <div className="app-grid-overlay" />
            <header className="flex items-center justify-between px-5 py-5 sm:px-8">
                <Link href="/" aria-label="ScalePods home">
                    <Logo size={30} />
                </Link>
                <Link href="/dashboard/support" className="text-[12.5px] font-medium text-white/55 hover:text-white">
                    Help & support
                </Link>
            </header>
            <main className="flex flex-1 items-center justify-center px-4 pb-16 pt-24">{card}</main>
            <footer className="pb-6 text-center text-[11px] text-white/30">© {new Date().getFullYear()} ScalePods · support@scalepods.co</footer>
        </div>
    );
}

function TechInfo({ reference, details }: { reference?: string; details?: string }) {
    const [copied, setCopied] = useState(false);
    const text = [reference && `Reference: ${reference}`, details, typeof window !== "undefined" ? `Page: ${window.location.href}` : "", `Time: ${new Date().toISOString()}`]
        .filter(Boolean)
        .join("\n");
    return (
        <div className="mt-6 rounded-xl px-3.5 py-3 text-[12px]" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
            <div className="flex items-center justify-between gap-3">
                <span className="text-white/50">
                    {reference ? (
                        <>
                            Reference <code className="font-mono text-white/80">{reference}</code>
                        </>
                    ) : (
                        "Technical details"
                    )}
                </span>
                <button
                    type="button"
                    onClick={() => {
                        navigator.clipboard?.writeText(text).then(() => {
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1800);
                        });
                    }}
                    className="inline-flex items-center gap-1.5 font-medium text-white/60 hover:text-white"
                >
                    {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy for support"}
                </button>
            </div>
            {details && (
                <details className="mt-2">
                    <summary className="cursor-pointer text-white/40 hover:text-white/70">Show error message</summary>
                    <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] text-white/60">{details}</pre>
                </details>
            )}
        </div>
    );
}
