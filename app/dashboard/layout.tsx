"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
    Activity, AlertCircle, Briefcase, Sparkles, Lock, BarChart2, Bell, Bot, ChevronDown, ChevronRight, ChevronsLeft, ChevronsRight, CreditCard, Inbox, KeyRound, LayoutDashboard, LifeBuoy, LogOut, Menu,
    Mail, MessageSquare, Phone, Rocket, Search, Send, Settings, Settings2, ShieldCheck, UserMinus, Users, Wallet, X as XIcon,
} from "lucide-react";
import { FaPhoneAlt, FaWhatsapp } from "react-icons/fa";
import { Suspense, useEffect, useMemo, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import { Logo, LogoMark } from "@/components/brand/logo";
import { Toaster, cx, toast } from "@/components/saas/ui";
import { NetworkGuard } from "@/components/platform/network-guard";
import { OnboardingProvider, useOnboarding } from "@/components/onboarding/onboarding";
import { HelpCenter } from "@/components/help/help-center";
import { AiCopilotProvider, useOptionalAiCopilot } from "@/components/email/AiCopilotContext";
import { useWorkspacePlan } from "@/lib/platform/use-workspace-plan";
import { usePersistentState } from "@/lib/saas/store";
import { logout } from "@/app/actions/auth";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NavItem = { title: string; href: string; icon: ComponentType<any> };
type NavGroup = { key: string; label: string; color: string; icon: NavItem["icon"]; base: string; items: NavItem[]; badge?: string };

const OVERVIEW: NavItem[] = [
    { title: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
    { title: "Leads", href: "/dashboard/leads", icon: Users },
];

const GROUPS: NavGroup[] = [
    {
        key: "voice",
        label: "Voice",
        color: "#A78BFA",
        icon: FaPhoneAlt,
        base: "/dashboard/voice",
        items: [
            { title: "Overview", href: "/dashboard/voice", icon: LayoutDashboard },
            { title: "Campaigns", href: "/dashboard/voice/campaigns", icon: Rocket },
            { title: "Agent studio", href: "/dashboard/voice/setup", icon: Bot },
            { title: "Call logs", href: "/dashboard/voice/logs", icon: Phone },
            { title: "Analytics", href: "/dashboard/voice/analytics", icon: BarChart2 },
        ],
    },
    {
        key: "email",
        label: "Email",
        color: "#60A5FA",
        icon: Mail,
        base: "/dashboard/email",
        // sections of the email app (components/email/EmailApp.tsx), chosen with ?tab=
        items: [
            { title: "Email accounts", href: "/dashboard/email", icon: Mail },
            { title: "Campaigns", href: "/dashboard/email?tab=campaigns", icon: Send },
            { title: "Leads", href: "/dashboard/email?tab=leads", icon: Users },
            { title: "Unibox", href: "/dashboard/email?tab=unibox", icon: Inbox },
            { title: "Sales CRM", href: "/dashboard/email?tab=crm", icon: Briefcase },
            { title: "Reports", href: "/dashboard/email?tab=reports", icon: BarChart2 },
            { title: "AI agents", href: "/dashboard/email?tab=agents", icon: Bot },
            { title: "AI copilot", href: "/dashboard/email?tab=ai-settings", icon: Sparkles },
            { title: "Settings", href: "/dashboard/email?tab=settings", icon: Settings2 },
        ],
    },
    {
        key: "whatsapp",
        label: "WhatsApp",
        color: "#25D366",
        icon: FaWhatsapp,
        base: "/dashboard/whatsapp",
        badge: "Soon",
        items: [
            { title: "Overview", href: "/dashboard/whatsapp", icon: LayoutDashboard },
            { title: "Conversations", href: "/dashboard/whatsapp/messages", icon: MessageSquare },
            { title: "Settings", href: "/dashboard/whatsapp/settings", icon: Settings2 },
        ],
    },
];

const WORKSPACE: NavItem[] = [
    { title: "Credentials", href: "/dashboard/credentials", icon: KeyRound },
    { title: "Billing", href: "/dashboard/billing", icon: CreditCard },
    { title: "Settings", href: "/dashboard/settings", icon: Settings },
    { title: "Help & support", href: "/dashboard/support", icon: LifeBuoy },
];

export default function DashboardLayout({ children }: { children: ReactNode }) {
    return (
        <OnboardingProvider>
            <AiCopilotProvider>
                {/* useSearchParams (email ?tab= sections) needs a Suspense boundary */}
                <Suspense fallback={null}>
                    <Shell>{children}</Shell>
                </Suspense>
            </AiCopilotProvider>
        </OnboardingProvider>
    );
}

/** Exact page match; links with ?tab= (email sections) also compare the tab. */
function isActive(pathname: string, href: string, tab: string | null) {
    const [path, query] = href.split("?");
    if (pathname !== path) return false;
    const want = new URLSearchParams(query ?? "").get("tab");
    if (path === "/dashboard/email") return want ? tab === want : !tab || tab === "fleet";
    return true;
}

function Shell({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const tab = useSearchParams().get("tab");
    const [mobileOpen, setMobileOpen] = useState(false);
    const [ui, patchUi] = usePersistentState<{ sidebarCollapsed: boolean }>("ui.layout", { sidebarCollapsed: false });
    const collapsed = ui.sidebarCollapsed;
    const [userEmail, setUserEmail] = useState<string | null>(null);
    const [adminInfo, setAdminInfo] = useState<{ admin: boolean; viewingAs: string | null }>({ admin: false, viewingAs: null });
    const activeGroup = GROUPS.find((g) => pathname.startsWith(g.base))?.key;
    const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
    const plan = useWorkspacePlan(); // real subscription from Supabase (billing engine)
    const tour = useOnboarding();
    const copilot = useOptionalAiCopilot();

    useEffect(() => {
        fetch("/api/auth/session")
            .then((r) => r.json())
            .then((d) => setUserEmail(d.email ?? null))
            .catch(() => setUserEmail(null));
        fetch("/api/admin/me", { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => setAdminInfo({ admin: !!d.admin, viewingAs: d.viewingAs ?? null }))
            .catch(() => {});
    }, []);
    useEffect(() => setMobileOpen(false), [pathname]);
    useEffect(() => {
        if (activeGroup) setOpenGroups((s) => ({ ...s, [activeGroup]: true }));
    }, [activeGroup]);
    // the guide points at a sidebar item: make sure its group is open
    useEffect(() => {
        const g = tour.highlight ? GROUPS.find((x) => x.items.some((i) => i.href === tour.highlight)) : null;
        if (g) setOpenGroups((s) => ({ ...s, [g.key]: true }));
    }, [tour.highlight]);
    // settings live in Supabase — say so loudly if they cannot be loaded or saved
    useEffect(() => {
        let shown = "";
        const on = (e: Event) => {
            const d = (e as CustomEvent).detail as { status: string; error: string | null };
            if (d?.error && d.error !== shown) {
                shown = d.error;
                toast("Settings are not being saved", { description: d.error, tone: "error" });
            }
        };
        window.addEventListener("sp:settings-status", on);
        return () => window.removeEventListener("sp:settings-status", on);
    }, []);
    const lockedToast = () => toast("Locked during setup", { description: "Follow the guide, or skip the tutorial to unlock every page." });

    const narrow = collapsed && !mobileOpen;

    const crumbs = useMemo(() => {
        for (const g of GROUPS) {
            const item = g.items.find((i) => i.href === pathname);
            if (item) return [g.label, item.title === "Overview" ? "Overview" : item.title];
            if (pathname.startsWith(g.base)) return [g.label, "Details"];
        }
        const all = [...OVERVIEW, ...WORKSPACE];
        const hit = all.find((i) => i.href === pathname);
        return ["Workspace", hit?.title ?? "Dashboard"];
    }, [pathname]);

    const toggleCollapsed = () => patchUi((p) => ({ sidebarCollapsed: !p.sidebarCollapsed }));

    const renderLink = (item: NavItem, color?: string) => {
        const active = isActive(pathname, item.href, tab);
        const Icon = item.icon;
        const pointed = tour.highlight === item.href && !active;
        if (tour.isLocked(item.href)) {
            return (
                <button
                    key={item.href}
                    type="button"
                    onClick={lockedToast}
                    title={narrow ? `${item.title} (locked)` : "Locked during setup"}
                    className={cx("flex h-9 w-full cursor-not-allowed items-center gap-3 rounded-[10px] text-[13px] font-medium text-white/25", narrow ? "justify-center px-0" : "px-3")}
                >
                    <Icon size={16} className="shrink-0 opacity-50" />
                    {!narrow && <span className="flex-1 truncate text-left">{item.title}</span>}
                    {!narrow && <Lock size={12} className="shrink-0 opacity-60" />}
                </button>
            );
        }
        return (
            <Link
                key={item.href}
                href={item.href}
                title={narrow ? item.title : undefined}
                className={cx(
                    "group relative flex h-9 items-center gap-3 rounded-[10px] text-[13px] transition-colors",
                    narrow ? "justify-center px-0" : "px-3",
                    active ? "font-semibold text-white" : "font-medium text-white/55 hover:bg-white/[0.05] hover:text-white",
                )}
                style={
                    active
                        ? { background: "linear-gradient(90deg, rgba(99,102,241,0.22), rgba(99,102,241,0.06))", boxShadow: "inset 0 0 0 1px rgba(129,140,248,0.28)" }
                        : pointed
                          ? { boxShadow: "0 0 0 2px rgba(167,139,250,0.7), 0 0 18px rgba(167,139,250,0.45)", animation: "sp-tour-pulse 1.6s ease-in-out infinite" }
                          : undefined
                }
            >
                {active && <span className="absolute left-0 top-2 h-5 w-[3px] rounded-r-full" style={{ background: color ?? "#818CF8" }} />}
                <Icon size={16} className="shrink-0" style={{ color: active ? color ?? "#A5B4FC" : undefined, opacity: active ? 1 : 0.8 }} />
                {!narrow && <span className="truncate">{item.title}</span>}
                {pointed && !narrow && (
                    <span className="ml-auto rounded-full px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide" style={{ background: "rgba(167,139,250,0.2)", color: "#C4B5FD" }}>
                        Here
                    </span>
                )}
            </Link>
        );
    };

    const sectionLabel = (c: ReactNode) =>
        narrow ? <div className="mx-auto my-3 h-px w-6 bg-white/10" /> : <div className="px-3 pb-1.5 pt-4 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/30">{c}</div>;

    return (
        <div className="app-canvas flex h-[100dvh] overflow-hidden">
            <div className="app-grid-overlay" />

            {/* Mobile top bar */}
            <div className="mobile-topbar fixed inset-x-0 top-0 z-[180] h-14 items-center gap-3 border-b px-4" style={{ background: "rgba(8,10,15,0.85)", backdropFilter: "blur(20px)", WebkitBackdropFilter: "blur(20px)", borderColor: "var(--line)" }}>
                <button
                    onClick={() => setMobileOpen((v) => !v)}
                    aria-label={mobileOpen ? "Close menu" : "Open menu"}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border text-white"
                    style={{ background: "rgba(255,255,255,0.05)", borderColor: "var(--line-strong)" }}
                >
                    {mobileOpen ? <XIcon size={18} /> : <Menu size={18} />}
                </button>
                <Logo size={28} compact />
                <span className="ml-auto mr-12 truncate text-[13px] font-semibold text-white/80">{crumbs[1]}</span>
            </div>

            <div className={`sidebar-backdrop${mobileOpen ? " is-open" : ""}`} onClick={() => setMobileOpen(false)} />

            {/* Sidebar */}
            <aside
                className={cx("sp-sidebar flex shrink-0 flex-col border-r", mobileOpen && "is-open")}
                style={{
                    width: narrow ? 72 : 256,
                    background: "linear-gradient(180deg, rgba(14,17,24,0.78), rgba(9,11,16,0.82))",
                    backdropFilter: "blur(28px) saturate(150%)",
                    WebkitBackdropFilter: "blur(28px) saturate(150%)",
                    borderColor: "var(--line)",
                    transition: "width 220ms cubic-bezier(0.4,0,0.2,1), transform 280ms cubic-bezier(0.4,0,0.2,1)",
                }}
            >
                {/* Brand */}
                <div className={cx("flex h-16 shrink-0 items-center border-b", narrow ? "justify-center px-0" : "justify-between px-4")} style={{ borderColor: "var(--line)" }}>
                    <Link href="/dashboard" className="flex items-center" aria-label="ScalePods home">
                        {narrow ? <LogoMark size={32} /> : <Logo size={32} />}
                    </Link>
                    {!narrow && (
                        <button onClick={toggleCollapsed} aria-label="Collapse sidebar" className="hidden h-7 w-7 items-center justify-center rounded-md text-white/40 transition-colors hover:bg-white/[0.06] hover:text-white lg:flex">
                            <ChevronsLeft size={15} />
                        </button>
                    )}
                </div>

                <nav className="sp-scroll flex-1 overflow-y-auto overflow-x-hidden px-3 pb-4">
                    {sectionLabel("Overview")}
                    <div className="space-y-0.5">
                        {OVERVIEW.map((i) => renderLink(i))}
                    </div>

                    {sectionLabel("Channels")}
                    <div className="space-y-1">
                        {GROUPS.map((g) => {
                            const open = !!openGroups[g.key];
                            const GIcon = g.icon;
                            const groupActive = activeGroup === g.key;
                            if (g.items.every((i) => tour.isLocked(i.href))) {
                                return (
                                    <button
                                        key={g.key}
                                        type="button"
                                        onClick={lockedToast}
                                        title={`${g.label} (locked)`}
                                        className={cx("flex h-9 w-full cursor-not-allowed items-center gap-3 rounded-[10px] text-[13px] font-semibold text-white/25", narrow ? "justify-center px-0" : "px-3")}
                                    >
                                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md opacity-50" style={{ background: `${g.color}1F`, color: g.color }}>
                                            <GIcon size={12} />
                                        </span>
                                        {!narrow && <span className="flex-1 text-left">{g.label}</span>}
                                        {!narrow && <Lock size={12} className="opacity-60" />}
                                    </button>
                                );
                            }
                            if (narrow) {
                                return (
                                    <Link
                                        key={g.key}
                                        href={g.items[0].href}
                                        title={g.label}
                                        className="flex h-9 items-center justify-center rounded-[10px] transition-colors hover:bg-white/[0.05]"
                                        style={groupActive ? { background: `${g.color}1F`, boxShadow: `inset 0 0 0 1px ${g.color}44` } : undefined}
                                    >
                                        <GIcon size={15} style={{ color: g.color }} />
                                    </Link>
                                );
                            }
                            return (
                                <div key={g.key}>
                                    <button
                                        onClick={() => setOpenGroups((s) => ({ ...s, [g.key]: !open }))}
                                        className="flex h-9 w-full items-center gap-3 rounded-[10px] px-3 text-[13px] font-semibold text-white/80 transition-colors hover:bg-white/[0.05] hover:text-white"
                                    >
                                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md" style={{ background: `${g.color}1F`, color: g.color }}>
                                            <GIcon size={12} />
                                        </span>
                                        <span className="flex-1 text-left">{g.label}</span>
                                        {g.badge && (
                                            <span className="rounded-full px-1.5 py-[1px] text-[9.5px] font-bold uppercase tracking-wide" style={{ background: `${g.color}1F`, color: g.color }}>
                                                {g.badge}
                                            </span>
                                        )}
                                        <ChevronDown size={14} className="text-white/35 transition-transform" style={{ transform: open ? "rotate(180deg)" : "none" }} />
                                    </button>
                                    {open && (
                                        <div className="ml-[22px] mt-0.5 space-y-0.5 border-l pl-2" style={{ borderColor: "var(--line)" }}>
                                            {g.items.map((i) => renderLink(i, g.color))}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {sectionLabel("Workspace")}
                    <div className="space-y-0.5">
                        {WORKSPACE.map((i) => renderLink(i))}
                        {adminInfo.admin && renderLink({ title: "Developer admin", href: "/dashboard/admin", icon: ShieldCheck }, "#F472B6")}
                    </div>
                </nav>

                {/* Plan card + account */}
                <div className="shrink-0 space-y-2 border-t p-3" style={{ borderColor: "var(--line)" }}>
                    {!narrow ? (
                        <Link href="/dashboard/billing" className="glass glass-hover block rounded-xl p-3">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-[12.5px] font-semibold text-white">{plan.name} plan</span>
                                <span className="rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ background: !plan.paid ? "rgba(245,158,11,0.16)" : "rgba(16,185,129,0.16)", color: !plan.paid ? "#FCD34D" : "#6EE7B7" }}>
                                    {!plan.loaded ? "…" : plan.paid ? (plan.status === "pending" ? "Payment due" : "Active") : "Free"}
                                </span>
                            </div>
                            <span className="mt-2.5 flex h-8 items-center justify-center gap-1.5 rounded-lg text-[12px] font-semibold text-white" style={{ background: "linear-gradient(135deg,#3B82F6,#6366F1)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.2)" }}>
                                <Rocket size={13} /> {plan.paid ? "Manage plan" : "Upgrade now"}
                            </span>
                        </Link>
                    ) : (
                        <Link href="/dashboard/billing" title="Upgrade" className="flex h-9 items-center justify-center rounded-[10px] text-white" style={{ background: "linear-gradient(135deg,#3B82F6,#6366F1)" }}>
                            <Rocket size={15} />
                        </Link>
                    )}

                    <div className={cx("flex items-center gap-2.5 rounded-xl", narrow ? "flex-col" : "px-1 py-1")}>
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-bold text-white" style={{ background: "linear-gradient(135deg,#3B82F6,#14B8A6)" }}>
                            {(userEmail?.[0] ?? "U").toUpperCase()}
                        </div>
                        {!narrow && (
                            <div className="min-w-0 flex-1 leading-tight">
                                <p className="truncate text-[12.5px] font-semibold text-white">{userEmail ? userEmail.split("@")[0] : "Account"}</p>
                                <p className="truncate text-[11px] text-white/40">{userEmail ?? "Signed in"}</p>
                            </div>
                        )}
                        <button
                            onClick={async () => {
                                await logout();
                                window.location.href = "/";
                            }}
                            title="Sign out"
                            aria-label="Sign out"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white/45 transition-colors hover:bg-red-500/10 hover:text-red-300"
                        >
                            <LogOut size={15} />
                        </button>
                    </div>
                    {narrow && (
                        <button onClick={toggleCollapsed} aria-label="Expand sidebar" className="hidden h-8 w-full items-center justify-center rounded-lg text-white/40 hover:bg-white/[0.06] hover:text-white lg:flex">
                            <ChevronsRight size={15} />
                        </button>
                    )}
                </div>
            </aside>

            {/* Main */}
            <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
                <header className="hidden h-16 shrink-0 items-center justify-between gap-4 border-b px-6 lg:flex" style={{ background: "rgba(8,10,15,0.55)", backdropFilter: "blur(20px)", WebkitBackdropFilter: "blur(20px)", borderColor: "var(--line)" }}>
                    <div className="flex min-w-0 items-center gap-2 text-[13px]">
                        <span className="text-white/40">{crumbs[0]}</span>
                        <ChevronRight size={13} className="text-white/25" />
                        <span className="truncate font-semibold text-white">{crumbs[1]}</span>
                    </div>
                    <div className="flex items-center gap-2">
                        {copilot && !pathname.startsWith("/dashboard/admin") && (
                            <button
                                type="button"
                                onClick={copilot.openCopilot}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#101013]/90 px-2.5 text-[12px] font-medium text-zinc-200 transition-colors hover:border-blue-500/45 hover:text-white"
                                title="Open ScalePods AI Copilot (Cmd/Ctrl+K)"
                            >
                                <Sparkles size={13} className="text-blue-400" />
                                <span>AI Copilot</span>
                                <kbd className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">⌘K</kbd>
                            </button>
                        )}
                        <Link href="/dashboard/billing" className="sp-btn sp-btn-primary sp-btn-sm">
                            <Rocket /> {plan.paid ? plan.name : "Upgrade"}
                        </Link>
                    </div>
                </header>

                {adminInfo.viewingAs && (
                    <div className="flex flex-wrap items-center justify-center gap-3 px-4 py-2 text-[12.5px] font-semibold" style={{ background: "rgba(244,114,182,0.14)", color: "#F9A8D4" }}>
                        <ShieldCheck size={14} /> Developer view: you are seeing the workspace “{adminInfo.viewingAs}”. Changes you make apply to this client.
                        <button
                            type="button"
                            className="rounded-md bg-white/10 px-2 py-0.5 text-white hover:bg-white/20"
                            onClick={() => fetch("/api/admin/impersonate", { method: "DELETE" }).then(() => (window.location.href = "/dashboard/admin"))}
                        >
                            Back to my workspace
                        </button>
                    </div>
                )}
                <main className="sp-scroll dashboard-main min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-6">{children}</main>
            </div>

            <Toaster />
            <NetworkGuard />
            <HelpCenter />
            <style>{`@keyframes sp-tour-pulse { 0%,100% { box-shadow: 0 0 0 2px rgba(167,139,250,0.7), 0 0 10px rgba(167,139,250,0.3) } 50% { box-shadow: 0 0 0 2px rgba(167,139,250,1), 0 0 22px rgba(167,139,250,0.6) } }`}</style>
        </div>
    );
}

