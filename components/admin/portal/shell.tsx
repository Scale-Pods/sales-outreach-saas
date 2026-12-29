"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { ComponentType, ReactNode } from "react";
import { Activity, Building2, LogOut, ClipboardList, Eye, HeartPulse, Inbox, LayoutDashboard, LifeBuoy, Lock, Menu, Phone, Receipt, ShieldCheck, Users, X } from "lucide-react";
import { LogoMark } from "@/components/brand/logo";
import { cx } from "@/components/saas/ui";
import { ACCENT } from "./kit";
import { ThemeToggle } from "@/components/platform/theme";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Item = { href: string; label: string; icon: ComponentType<any>; exact?: boolean; also?: string; badge?: number; title: string };

/** Developer portal frame: its own sidebar (not the customer dashboard), every channel's ops in one place. */
export function PortalShell({ email, viewingAs, openTickets, children }: { email: string; viewingAs: string | null; openTickets: number; children: ReactNode }) {
    const path = usePathname() ?? "/admin";
    const [open, setOpen] = useState(false);
    // One console for voice and email (the email pages still ask for the authenticator once per sign-in).
    const groups: { label: string; color: string; items: Item[] }[] = [
        {
            label: "Console",
            color: ACCENT,
            items: [
                { href: "/admin", label: "Overview", title: "Figures and latest problems across all clients", icon: LayoutDashboard, exact: true },
                { href: "/admin/workspaces", label: "Workspaces", title: "Every client account: open one, or enter it as the client", icon: Building2 },
                { href: "/admin/email", label: "Health & problems", title: "E-mail and WhatsApp: who needs help and whether sending is running", icon: HeartPulse, exact: true, also: "/admin/whatsapp" },
                { href: "/admin/support", label: "Support tickets", title: "Customer tickets and replies", icon: LifeBuoy, badge: openTickets },
                { href: "/admin/maqsam", label: "Maqsam rates", title: "Voice call prices for Maqsam", icon: Phone },
                { href: "/admin/dialnexa", label: "Dialnexa rates", title: "Voice call prices for Dialnexa", icon: Phone },
                { href: "/admin/email/tickets", label: "Ticket workbench", title: "Answer a ticket while checking and fixing that account", icon: Inbox },
            ],
        },
        {
            label: "Logs",
            color: ACCENT,
            items: [
                { href: "/admin/audit", label: "Activity log", title: "What was done, by whom, in which account", icon: ClipboardList },
                { href: "/admin/email/audit", label: "Fix history and undo", title: "Fixes made from this portal, with undo where possible", icon: Lock },
                { href: "/admin/users", label: "Logins", title: "Who can sign in: sign out or delete a login", icon: Users },
            ],
        },
        {
            label: "Channels and costs",
            color: ACCENT,
            items: [
                { href: "/admin/voice", label: "Voice operations", title: "Voice calling across all clients", icon: Phone },
                { href: "/admin/costs", label: "API costs", title: "What ScalePods pays for AI", icon: Receipt },
                { href: "/admin/analytics", label: "Website insights", title: "Visitors, clicks and heatmaps", icon: Activity },
            ],
        },
    ];
    const active = (i: Item) => (!!i.also && path.startsWith(i.also)) || (i.exact ? path === i.href : path === i.href || path.startsWith(`${i.href}/`));

    const nav = (
        <nav className="flex h-full flex-col">
            <div className="flex items-center gap-2.5 px-4 pb-4 pt-5">
                <LogoMark size={28} />
                <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-fg">ScalePods</p>
                    <p className="text-[11.5px] text-fg-3">
                        Developer portal
                    </p>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-4">
                {groups.map((g) => (
                    <div key={g.label}>
                        <p className="px-3 pb-1.5 pt-5 text-[11.5px] font-medium text-fg-4">{g.label}</p>
                        {g.items.map((i) => {
                            const on = active(i);
                            return (
                                <Link
                                    key={i.href}
                                    href={i.href}
                                    title={i.title}
                                    onClick={() => setOpen(false)}
                                    className={cx("relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors", on ? "bg-tint/[0.07] text-fg" : "text-fg-2 hover:bg-tint/[0.04] hover:text-fg")}
                                >
                                    <i.icon size={15} className={on ? "text-brand" : "text-fg-3"} />
                                    <span className="flex-1 truncate">{i.label}</span>
                                    {!!i.badge && (
                                        <span className="rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white" style={{ background: ACCENT }}>
                                            {i.badge}
                                        </span>
                                    )}
                                </Link>
                            );
                        })}
                    </div>
                ))}
            </div>
            <div className="space-y-2 border-t px-4 py-4" style={{ borderColor: "var(--line)" }}>
                <p className="truncate text-[11.5px] text-fg-2" title={email}>
                    <ShieldCheck size={12} className="mr-1 inline" style={{ color: ACCENT }} />
                    {email}
                </p>
                <button
                    type="button"
                    onClick={async () => {
                        await fetch("/api/auth/logout", { method: "POST", cache: "no-store" }).catch(() => undefined);
                        window.location.href = "/";
                    }}
                    className="flex items-center gap-2 text-[12px] text-fg-3 hover:text-danger"
                >
                    <LogOut size={13} /> Sign out
                </button>
            </div>
        </nav>
    );

    return (
        <div className="app-canvas flex h-[100dvh] overflow-hidden">
            <div className="app-grid-overlay" />
            <aside className="sp-chrome relative z-10 hidden w-60 shrink-0 border-r lg:block">
                {nav}
            </aside>
            {open && (
                <div className="fixed inset-0 z-[200] lg:hidden" onClick={() => setOpen(false)}>
                    <div className="absolute inset-0 bg-black/60" />
                    <aside className="absolute inset-y-0 left-0 w-64 border-r" style={{ borderColor: "var(--line)", background: "rgb(var(--canvas))" }} onClick={(e) => e.stopPropagation()}>
                        {nav}
                    </aside>
                </div>
            )}
            <div className="relative z-10 flex min-w-0 flex-1 flex-col">
                <header className="sp-chrome flex h-14 shrink-0 items-center gap-3 border-b px-4 lg:px-6">
                    <button type="button" className="text-fg-2 lg:hidden" onClick={() => setOpen((v) => !v)} aria-label="Menu">
                        {open ? <X size={18} /> : <Menu size={18} />}
                    </button>
                    <p className="truncate text-[12px] text-fg-3">Developer portal · every workspace</p>
                    {viewingAs && (
                        <span className="ml-auto flex items-center gap-2 rounded-full px-3 py-1 text-[11.5px] font-semibold" style={{ background: "rgb(var(--warning) / 0.12)", color: "rgb(var(--warning))" }}>
                            <Eye size={12} /> Inside “{viewingAs}”
                            <a href="/dashboard" className="underline">open its app</a>
                            <button
                                type="button"
                                className="underline"
                                onClick={() => fetch("/api/admin/impersonate", { method: "DELETE" }).then(() => window.location.reload())}
                            >
                                leave
                            </button>
                        </span>
                    )}
                    <ThemeToggle className={viewingAs ? "" : "ml-auto"} />
                </header>
                <main className="min-w-0 flex-1 overflow-y-auto">
                    <div className="mx-auto w-full max-w-[1440px] px-4 py-6 lg:px-8">{children}</div>
                </main>
            </div>
        </div>
    );
}
