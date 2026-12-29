"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Cookie,
    Activity, AlertCircle, Briefcase, Sparkles, Lock, BarChart2, Bell, Bot, ChevronDown, ChevronRight, ChevronsLeft, ChevronsRight, CreditCard, Inbox, KeyRound, LayoutDashboard, LifeBuoy, LogOut, Menu,
    Mail, MessageSquare, Phone, Rocket, Search, Send, Settings, Settings2, ShieldCheck, UserMinus, Users, Wallet, X as XIcon,
} from "lucide-react";
import { FaPhoneAlt, FaWhatsapp } from "react-icons/fa";
import { Suspense, useEffect, useMemo, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import { Logo, LogoMark } from "@/components/brand/logo";
import { cx, toast } from "@/components/saas/ui";
import { NetworkGuard } from "@/components/platform/network-guard";
import { VoiceGuideProvider, useVoiceGuide } from "@/components/voice/guide/voice-guide";
import { cachedFetchJson } from "@/lib/email/client-cache";
import { resolveEmailTabKey, resolveEmailTabLabel } from "@/lib/email/tab-labels";
import { useWorkspacePlan } from "@/lib/platform/use-workspace-plan";
import { usePersistentState } from "@/lib/saas/store";
import { ALL_CHANNELS, CHANNELS_KEY } from "@/lib/outreach/channels";
import { logout } from "@/app/actions/auth";
import { openCookieSettings } from "@/components/legal/cookie-consent";
import { ThemeToggle } from "@/components/platform/theme";
import { GlobalAiCopilotShell } from "@/components/ai/GlobalAiCopilotShell";
import { UpgradeModalHost } from "@/components/platform/upgrade-modal";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NavItem = { title: string; href: string; icon: ComponentType<any> };
type NavGroup = { key: string; label: string; color: string; icon: NavItem["icon"]; base: string; items: NavItem[]; badge?: string };

const OVERVIEW: NavItem[] = [
    { title: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
    { title: "Leads", href: "/dashboard/leads", icon: Users },
    { title: "Outreach", href: "/dashboard/outreach", icon: Rocket },
    // one CRM for email and WhatsApp
    { title: "Sales CRM", href: "/dashboard/crm", icon: Briefcase },
    // its own top-level item (it feeds every channel, not only email)
    ...(process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL === "true"
        ? [{ title: "Lead Discovery", href: "/dashboard/leads/discover", icon: Search }]
        : []),
];

const GROUPS: NavGroup[] = [
    {
        key: "voice",
        label: "Voice",
        color: "#8B5CF6",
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
        color: "#3B82F6",
        icon: Mail,
        base: "/dashboard/email",
        // sections of the email app (components/email/EmailApp.tsx), chosen with ?tab=
        items: [
            { title: "Email accounts", href: "/dashboard/email", icon: Mail },
            { title: "Campaigns", href: "/dashboard/email?tab=campaigns", icon: Send },
            { title: "Leads", href: "/dashboard/email?tab=leads", icon: Users },
            { title: "Unibox", href: "/dashboard/email?tab=unibox", icon: Inbox },
            { title: "Reports", href: "/dashboard/email?tab=reports", icon: BarChart2 },
            { title: "AI agents", href: "/dashboard/email?tab=agents", icon: Bot },
            { title: "Email settings", href: "/dashboard/email?tab=settings", icon: Settings2 },
        ],
    },
    {
        key: "whatsapp",
        label: "WhatsApp",
        color: "#25D366",
        icon: FaWhatsapp,
        base: "/dashboard/whatsapp",
        items: [
            { title: "Overview", href: "/dashboard/whatsapp", icon: LayoutDashboard },
            { title: "Conversations", href: "/dashboard/whatsapp/messages", icon: MessageSquare },
            { title: "Campaigns", href: "/dashboard/whatsapp/campaigns", icon: Send },
            { title: "Analytics", href: "/dashboard/whatsapp/analytics", icon: BarChart2 },
            { title: "Settings", href: "/dashboard/whatsapp/settings", icon: Settings2 },
        ],
    },
];

const WORKSPACE: NavItem[] = [
    // one AI copilot for email and WhatsApp
    { title: "AI copilot", href: "/dashboard/copilot", icon: Sparkles },
    { title: "Credentials", href: "/dashboard/credentials", icon: KeyRound },
    { title: "Billing", href: "/dashboard/billing", icon: CreditCard },
    { title: "Settings", href: "/dashboard/settings", icon: Settings },
    { title: "Help & support", href: "/dashboard/support", icon: LifeBuoy },
];

export default function DashboardLayout({ children }: { children: ReactNode }) {
    return (
        <VoiceGuideProvider>
            {/* useSearchParams (email ?tab= sections) needs a Suspense boundary */}
            <Suspense fallback={null}>
                <Shell>{children}</Shell>
            </Suspense>
            <UpgradeModalHost />
        </VoiceGuideProvider>
    );
}

/** Exact page match; links with ?tab= (email sections) compare canonical Email tab keys. */
function isActive(pathname: string, href: string, tab: string | null) {
    const [path] = href.split("?");
    if (pathname !== path) return false;
    if (path === "/dashboard/email") {
        const want = new URL(href, "http://localhost").searchParams.get("tab") || "fleet";
        return want === resolveEmailTabKey(tab);
    }
    return true;
}

function Shell({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const searchTab = searchParams.get("tab");
    const searchCampaignId = searchParams.get("campaignId");
    const [emailQuery, setEmailQuery] = useState<{ tab: string | null; campaignId: string | null }>({
        tab: searchTab,
        campaignId: searchCampaignId,
    });
    useEffect(() => {
        setEmailQuery({ tab: searchTab, campaignId: searchCampaignId });
    }, [searchTab, searchCampaignId]);
    useEffect(() => {
        if (pathname !== "/dashboard/email") return;
        const syncFromLocation = () => {
            const p = new URLSearchParams(window.location.search);
            setEmailQuery({ tab: p.get("tab"), campaignId: p.get("campaignId") });
        };
        window.addEventListener("sp:email-tab-change", syncFromLocation);
        window.addEventListener("popstate", syncFromLocation);
        return () => {
            window.removeEventListener("sp:email-tab-change", syncFromLocation);
            window.removeEventListener("popstate", syncFromLocation);
        };
    }, [pathname]);
    const tab = pathname === "/dashboard/email" ? emailQuery.tab : searchTab;
    const campaignId = pathname === "/dashboard/email" ? emailQuery.campaignId : searchCampaignId;
    const [mobileOpen, setMobileOpen] = useState(false);
    const [ui, patchUi] = usePersistentState<{ sidebarCollapsed: boolean }>("ui.layout", { sidebarCollapsed: false });
    const collapsed = ui.sidebarCollapsed;
    // a workspace can hide the channels it doesn't use (Settings); the one on screen always shows
    const [channels] = usePersistentState(CHANNELS_KEY, ALL_CHANNELS);
    const [userEmail, setUserEmail] = useState<string | null>(null);
    // profile photo and name from Settings > Account (kept in sync when the photo changes)
    const [userAvatarUrl, setUserAvatarUrl] = useState<string | null>(null);
    const [userFullName, setUserFullName] = useState<string | null>(null);
    const [adminInfo, setAdminInfo] = useState<{ admin: boolean; viewingAs: string | null }>({ admin: false, viewingAs: null });
    const activeGroup = GROUPS.find((g) => pathname.startsWith(g.base))?.key;
    const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
    const plan = useWorkspacePlan(); // real subscription from Supabase (billing engine)
    const tour = useVoiceGuide();
    // locks apply after mount: the server render never has them, and a mismatch would rebuild the page
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);
    // the CRM stays open during the voice setup guide, as it did when it sat under Email
    const isLocked = (href: string) => mounted && href !== "/dashboard/crm" && tour.isLocked(href);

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
    useEffect(() => {
        let cancelled = false;
        // shared with the email pages, which ask for the same profile as they open
        const loadProfile = (force = false) => {
            cachedFetchJson("/api/email/profile", { force })
                .then((d) => {
                    if (cancelled || !d?.success) return;
                    setUserAvatarUrl(d.profile?.avatar_url || null);
                    setUserFullName(d.profile?.full_name || null);
                })
                .catch(() => {});
        };
        loadProfile();
        const onUpdated = () => loadProfile(true);
        window.addEventListener("scalepods:profile-updated", onUpdated);
        return () => {
            cancelled = true;
            window.removeEventListener("scalepods:profile-updated", onUpdated);
        };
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
        if (pathname === "/dashboard/email") {
            const label = resolveEmailTabLabel(tab);
            if (tab === "campaigns" && campaignId) {
                return ["Email", "Campaigns", "Campaign Editor"];
            }
            return ["Email", label];
        }
        for (const g of GROUPS) {
            const item = g.items.find((i) => isActive(pathname, i.href, tab));
            if (item) return [g.label, item.title === "Overview" ? "Overview" : item.title];
            if (pathname.startsWith(g.base)) return [g.label, "Details"];
        }
        if (pathname.startsWith("/dashboard/outreach/")) return ["Overview", "Outreach", pathname.endsWith("/new") ? "New outreach" : "Details"];
        const overviewHit = OVERVIEW.find((i) => i.href === pathname);
        if (overviewHit) return ["Overview", overviewHit.title];
        const hit = WORKSPACE.find((i) => i.href === pathname);
        return ["Workspace", hit?.title ?? "Dashboard"];
    }, [pathname, tab, campaignId]);

    const toggleCollapsed = () => patchUi((p) => ({ sidebarCollapsed: !p.sidebarCollapsed }));

    const renderLink = (item: NavItem) => {
        const active = isActive(pathname, item.href, tab);
        const Icon = item.icon;
        const pointed = tour.highlight === item.href && !active;
        if (isLocked(item.href)) {
            return (
                <button
                    key={item.href}
                    type="button"
                    onClick={lockedToast}
                    title={narrow ? `${item.title} (locked)` : "Locked during setup"}
                    className={cx("flex h-8 w-full cursor-not-allowed items-center gap-2.5 rounded-lg text-[13px] font-medium text-fg-4", narrow ? "justify-center px-0" : "px-3")}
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
                    "group relative flex h-8 items-center gap-2.5 rounded-lg text-[13px] transition-colors",
                    narrow ? "justify-center px-0" : "px-3",
                    active ? "bg-brand/10 font-semibold text-brand before:absolute before:-left-3 before:top-1.5 before:bottom-1.5 before:w-[3px] before:rounded-r before:bg-brand" : "font-medium text-fg-2 hover:bg-tint/[0.05] hover:text-fg",
                )}
                style={pointed ? { boxShadow: "0 0 0 2px rgb(var(--brand))" } : undefined}
            >
                <Icon size={15} className={cx("shrink-0", active ? "text-brand" : "text-fg-3 group-hover:text-fg-2")} />
                {!narrow && <span className="truncate">{item.title}</span>}
                {pointed && !narrow && (
                    <span className="ml-auto rounded-full px-1.5 py-0.5 text-[10.5px] font-medium" style={{ background: "rgb(var(--brand) / 0.12)", color: "rgb(var(--brand))" }}>
                        Here
                    </span>
                )}
            </Link>
        );
    };

    const sectionLabel = (c: ReactNode) =>
        narrow ? <div className="mx-auto my-3 h-px w-6 bg-tint/10" /> : <div className="px-3 pb-1 pt-4 text-[10.5px] font-semibold uppercase tracking-wider text-fg-4">{c}</div>;

    return (
        <div className="app-canvas flex h-[100dvh] overflow-hidden">
            <div className="app-grid-overlay" />

            {/* Mobile top bar */}
            <div
                className="mobile-topbar sp-chrome fixed inset-x-0 top-0 z-[180] h-14 items-center gap-3 border-b px-4"
                style={/^\/dashboard\/(email|whatsapp|outreach)/.test(pathname) ? { background: "rgb(var(--surface))" } : undefined}
            >
                <button
                    onClick={() => setMobileOpen((v) => !v)}
                    aria-label={mobileOpen ? "Close menu" : "Open menu"}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border text-fg"
                    style={{ background: "rgb(var(--tint) / 0.05)", borderColor: "var(--line-strong)" }}
                >
                    {mobileOpen ? <XIcon size={18} /> : <Menu size={18} />}
                </button>
                <Logo size={28} compact />
                <span className="ml-auto truncate text-[13px] font-semibold text-fg">{crumbs[1]}</span>
                <div id="sp-page-actions-mobile" className="contents" />
                <ThemeToggle compact />
            </div>

            <div className={`sidebar-backdrop${mobileOpen ? " is-open" : ""}`} onClick={() => setMobileOpen(false)} />

            {/* Sidebar */}
            <aside
                className={cx("sp-sidebar sp-chrome flex shrink-0 flex-col border-r", mobileOpen && "is-open")}
                style={{ width: narrow ? 64 : 224, transition: "width 180ms ease, transform 220ms ease" }}
            >
                {/* Brand */}
                <div className={cx("flex h-14 shrink-0 items-center border-b", narrow ? "justify-center px-0" : "justify-between px-4")} style={{ borderColor: "var(--line)" }}>
                    <Link href="/dashboard" className="flex items-center" aria-label="ScalePods home">
                        {narrow ? <LogoMark size={32} /> : <Logo size={32} />}
                    </Link>
                    {!narrow && (
                        <button onClick={toggleCollapsed} aria-label="Collapse sidebar" className="hidden h-7 w-7 items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-tint/[0.06] hover:text-fg lg:flex">
                            <ChevronsLeft size={15} />
                        </button>
                    )}
                </div>

                <nav data-no-modal className="sp-scroll flex-1 overflow-y-auto overflow-x-hidden px-3 pb-4">
                    {sectionLabel("Overview")}
                    <div className="space-y-0.5">
                        {OVERVIEW.filter((i) => (i.href !== "/dashboard/outreach" && i.href !== "/dashboard/crm") || channels.email || channels.whatsapp).map((i) => renderLink(i))}
                    </div>

                    {sectionLabel("Channels")}
                    <div className="space-y-0.5">
                        {GROUPS.filter((g) => channels[g.key as keyof typeof ALL_CHANNELS] !== false || activeGroup === g.key).map((g) => {
                            const open = !!openGroups[g.key];
                            const GIcon = g.icon;
                            const groupActive = activeGroup === g.key;
                            if (g.items.every((i) => isLocked(i.href))) {
                                return (
                                    <button
                                        key={g.key}
                                        type="button"
                                        onClick={lockedToast}
                                        title={`${g.label} (locked)`}
                                        className={cx("flex h-8 w-full cursor-not-allowed items-center gap-2.5 rounded-lg text-[13px] font-semibold text-fg-4", narrow ? "justify-center px-0" : "px-3")}
                                    >
                                        <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-50">
                                            <GIcon size={13} />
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
                                        className="flex h-8 items-center justify-center rounded-lg transition-colors hover:bg-tint/[0.05]"
                                        style={groupActive ? { background: "rgb(var(--brand) / 0.1)" } : undefined}
                                    >
                                        <GIcon size={15} className={groupActive ? "text-brand" : "text-fg-3"} />
                                    </Link>
                                );
                            }
                            return (
                                <div key={g.key}>
                                    <button
                                        onClick={() => setOpenGroups((s) => ({ ...s, [g.key]: !open }))}
                                        className={cx("flex h-8 w-full items-center gap-2.5 rounded-lg px-3 text-[13px] font-semibold transition-colors hover:bg-tint/[0.05]", groupActive ? "text-fg" : "text-fg-2 hover:text-fg")}
                                    >
                                        <span className={cx("flex h-4 w-4 shrink-0 items-center justify-center", groupActive ? "text-brand" : "text-fg-3")}>
                                            <GIcon size={14} />
                                        </span>
                                        <span className="flex-1 text-left">{g.label}</span>
                                        {g.badge && (
                                            <span className="rounded bg-tint/[0.06] px-1.5 py-[1px] text-[10.5px] font-medium text-fg-3">
                                                {g.badge}
                                            </span>
                                        )}
                                        <ChevronDown size={14} className="text-fg-3 transition-transform" style={{ transform: open ? "rotate(180deg)" : "none" }} />
                                    </button>
                                    {open && (
                                        <div className="ml-[19px] mt-0.5 space-y-px border-l pl-2.5" style={{ borderColor: "var(--line)" }}>
                                            {g.items.map((i) => renderLink(i))}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {sectionLabel("Workspace")}
                    <div className="space-y-0.5">
                        {WORKSPACE.map((i) => renderLink(i))}
                        {adminInfo.admin && renderLink({ title: "Developer portal", href: "/admin", icon: ShieldCheck })}
                    </div>
                </nav>

                {/* Plan card + account */}
                <div className="shrink-0 space-y-2 border-t p-3" style={{ borderColor: "var(--line)" }}>
                    {!narrow ? (
                        <Link href="/dashboard/billing" data-no-modal={plan.paid ? "" : undefined} className="block rounded-lg border border-line bg-surface-2/60 p-2.5 transition-colors hover:bg-surface-2">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-[12.5px] font-semibold text-fg">{plan.loaded ? `${plan.name} plan` : "Your plan"}</span>
                                <span className={cx("rounded px-1.5 py-0.5 text-[10.5px] font-medium", !plan.loaded ? "bg-tint/[0.06] text-fg-3" : !plan.paid ? "bg-warning/10 text-warning" : "bg-success/10 text-success")}>
                                    {!plan.loaded ? "…" : plan.paid ? (plan.status === "pending" ? "Payment due" : "Active") : "Free"}
                                </span>
                            </div>
                            <span className="sp-btn sp-btn-secondary sp-btn-sm mt-2 w-full">
                                <Rocket /> {!plan.loaded || plan.paid ? "Manage plan" : "Upgrade now"}
                            </span>
                        </Link>
                    ) : (
                        <Link href="/dashboard/billing" title="Upgrade" data-no-modal={plan.paid ? "" : undefined} className="sp-btn sp-btn-secondary w-full !px-0">
                            <Rocket size={15} />
                        </Link>
                    )}

                    <div className={cx("flex items-center gap-2.5 rounded-xl", narrow ? "flex-col" : "px-1 py-1")}>
                        {userAvatarUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                                src={userAvatarUrl}
                                alt={userFullName || userEmail || "Profile photo"}
                                className="h-8 w-8 shrink-0 rounded-full border border-line object-cover"
                                onError={() => setUserAvatarUrl(null)}
                            />
                        ) : (
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-tint/[0.08] text-[12px] font-semibold text-fg">
                                {((userFullName || userEmail)?.[0] ?? "U").toUpperCase()}
                            </div>
                        )}
                        {!narrow && (
                            <div className="min-w-0 flex-1 leading-tight">
                                <p className="truncate text-[12.5px] font-semibold text-fg">{userFullName || (userEmail ? userEmail.split("@")[0] : "Account")}</p>
                                <p className="truncate text-[11px] text-fg-3">{userEmail ?? "Signed in"}</p>
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={openCookieSettings}
                            title="Manage cookies"
                            aria-label="Manage cookies"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-3 transition-colors hover:bg-tint/[0.06] hover:text-fg"
                        >
                            <Cookie size={15} />
                        </button>
                        <button
                            onClick={async () => {
                                // plain API route: works even when the page's server actions can't (stale deploy, proxy redirect)
                                await fetch("/api/auth/logout", { method: "POST", cache: "no-store" }).catch(() => logout().catch(() => undefined));
                                window.location.href = "/";
                            }}
                            title="Sign out"
                            aria-label="Sign out"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-3 transition-colors hover:bg-danger/10 hover:text-danger"
                        >
                            <LogOut size={15} />
                        </button>
                    </div>
                    {narrow && (
                        <button onClick={toggleCollapsed} aria-label="Expand sidebar" className="hidden h-8 w-full items-center justify-center rounded-lg text-fg-3 hover:bg-tint/[0.06] hover:text-fg lg:flex">
                            <ChevronsRight size={15} />
                        </button>
                    )}
                </div>
            </aside>

            {/* Main */}
            <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
                <header className="sp-chrome hidden h-14 shrink-0 items-center justify-between gap-4 border-b px-6 lg:flex">
                    <div className="flex min-w-0 items-center gap-2 text-[13px]">
                        <span className="text-fg-3">{crumbs[0]}</span>
                        <ChevronRight size={13} className="text-fg-4" />
                        {crumbs.length === 3 ? (
                            <>
                                <Link
                                    href={crumbs[1] === "Outreach" ? "/dashboard/outreach" : "/dashboard/email?tab=campaigns"}
                                    className="text-fg-3 hover:text-fg transition-colors"
                                >
                                    {crumbs[1]}
                                </Link>
                                <ChevronRight size={13} className="text-fg-4" />
                                <span className="truncate font-semibold text-fg">{crumbs[2]}</span>
                            </>
                        ) : (
                            <span className="truncate font-semibold text-fg">{crumbs[1]}</span>
                        )}
                    </div>
                    <div className="flex min-w-0 items-center gap-2">
                        {/* a full-screen page (the Unibox) puts its own controls here instead of a second bar */}
                        <div id="sp-page-actions" className="contents" />
                        <Link
                            href="/dashboard/support"
                            title="Help & support"
                            className={cx(
                                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium transition-colors",
                                pathname === "/dashboard/support"
                                    ? "border-brand/40 bg-brand/10 text-brand"
                                    : "border-line bg-surface text-fg-2 hover:border-tint/[0.18] hover:text-fg",
                            )}
                        >
                            <LifeBuoy size={14} /> Help
                        </Link>
                        <ThemeToggle />
                        <Link href="/dashboard/billing" data-no-modal={plan.paid ? "" : undefined} className="sp-btn sp-btn-primary sp-btn-sm">
                            <Rocket /> {!plan.loaded ? "Plan" : plan.paid ? plan.name : "Upgrade"}
                        </Link>
                    </div>
                </header>

                {adminInfo.viewingAs && (
                    <div className="flex flex-wrap items-center justify-center gap-3 px-4 py-2 text-[12.5px] font-semibold" style={{ background: "rgb(var(--warning) / 0.12)", color: "rgb(var(--warning))" }}>
                        <ShieldCheck size={14} /> Developer view: you are inside “{adminInfo.viewingAs}”. Changes you make on voice and email pages apply to this client, and each one is logged under your name.
                        <button
                            type="button"
                            className="rounded-md bg-tint/10 px-2 py-0.5 text-fg hover:bg-tint/20"
                            onClick={() => fetch("/api/admin/impersonate", { method: "DELETE" }).then(() => (window.location.href = "/admin"))}
                        >
                            Leave and back to the developer portal
                        </button>
                    </div>
                )}
                <main className="sp-scroll dashboard-main min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-6"><GlobalAiCopilotShell>{children}</GlobalAiCopilotShell></main>
            </div>

            <NetworkGuard />
        </div>
    );
}

