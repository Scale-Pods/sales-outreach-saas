"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Ban, Bell, Building2, Download, KeyRound, Mail, Settings, Trash2, UserCircle2, Users, Webhook } from "lucide-react";
import { Button, Card, Checkbox, Field, Input, Page, PageHeader, SaveBar, Select, Tabs, ToggleRow, toast } from "@/components/saas/ui";
import { useDraft, usePersistentState } from "@/lib/saas/store";
import { ALL_CHANNELS, CHANNELS_KEY } from "@/lib/outreach/channels";
import { forgotPassword } from "@/app/actions/auth";
import { getMarketingConsent, setMarketingConsent } from "@/app/actions/consent";
import { cachedFetchJson } from "@/lib/email/client-cache";
import type { WorkspaceRole } from "@/lib/email/workspace";

/*
 * One Settings page for the whole workspace. The account, team, notification and webhook
 * screens are the database-backed ones that used to live under Email → Settings; email-only
 * settings (blocklist, mailbox health, audit logs) stay in the email app.
 */

const Loading = () => <div className="h-40 animate-pulse rounded-xl border border-line bg-surface" />;
const SupabaseProfileView = dynamic(() => import("@/components/email/SupabaseProfileView").then((m) => m.SupabaseProfileView), { ssr: false, loading: Loading });
const SupabaseTeamView = dynamic(() => import("@/components/email/SupabaseTeamView").then((m) => m.SupabaseTeamView), { ssr: false, loading: Loading });
const WorkspaceNotificationsSection = dynamic(
    () => import("@/components/email/notifications/WorkspaceNotificationsSection").then((m) => m.WorkspaceNotificationsSection),
    { ssr: false, loading: Loading },
);
const SupabaseWebhooksView = dynamic(() => import("@/components/email/SupabaseWebhooksView").then((m) => m.SupabaseWebhooksView), { ssr: false, loading: Loading });
const AccountSecurityModal = dynamic(() => import("@/components/email/AccountSecurityModal").then((m) => m.AccountSecurityModal), { ssr: false });

type TabKey = "general" | "profile" | "team" | "notifications" | "api" | "danger";
const TAB_KEYS: TabKey[] = ["general", "profile", "team", "notifications", "api", "danger"];
/** Old hash names (and the email app's section names) that now land on one of these tabs. */
const TAB_ALIASES: Record<string, TabKey> = { webhooks: "api", account: "profile", workspace: "general" };

function readHash(): TabKey | null {
    const h = window.location.hash.replace("#", "");
    if ((TAB_KEYS as string[]).includes(h)) return h as TabKey;
    return TAB_ALIASES[h] ?? null;
}

type Ctx = { role: WorkspaceRole; email: string; workspaceName: string };

/** The signed-in user's role in the active workspace (the same source the email app uses). */
function useWorkspaceCtx(): Ctx {
    const [ctx, setCtx] = useState<Ctx>({ role: "member", email: "", workspaceName: "" });
    useEffect(() => {
        let alive = true;
        Promise.all([
            cachedFetchJson("/api/email/workspace/context", { ttlMs: 30_000 }).catch(() => null),
            fetch("/api/auth/session").then((r) => r.json()).catch(() => null),
        ]).then(([c, sess]) => {
            if (!alive) return;
            setCtx({
                role: (c?.workspace_role as WorkspaceRole) || "member",
                workspaceName: c?.workspace?.name || "",
                email: sess?.email || "",
            });
        });
        return () => {
            alive = false;
        };
    }, []);
    return ctx;
}

async function signOutEverywhere() {
    await Promise.all([
        fetch("/api/email/auth/logout", { method: "POST" }).catch(() => undefined),
        fetch("/api/auth/logout", { method: "POST", cache: "no-store" }).catch(() => undefined),
    ]);
    window.location.href = "/";
}

export default function SettingsPage() {
    const [tab, setTab] = useState<TabKey>("general");
    const ctx = useWorkspaceCtx();
    const [securityOpen, setSecurityOpen] = useState(false);
    useEffect(() => {
        const sync = () => {
            const h = readHash();
            if (h) setTab(h);
        };
        sync();
        window.addEventListener("hashchange", sync);
        return () => window.removeEventListener("hashchange", sync);
    }, []);
    const go = (t: TabKey) => {
        setTab(t);
        history.replaceState(null, "", `#${t}`);
    };

    return (
        <Page>
            <PageHeader icon={Settings} accent="#6366F1" eyebrow="Workspace" title="Settings" description="Your account, team, notifications and webhooks for every channel." />
            <Tabs
                value={tab}
                onChange={go}
                tabs={[
                    { value: "general", label: "General", icon: Building2 },
                    { value: "profile", label: "Account", icon: UserCircle2 },
                    { value: "team", label: "Team", icon: Users },
                    { value: "notifications", label: "Notifications", icon: Bell },
                    { value: "api", label: "Webhooks & API", icon: Webhook },
                    { value: "danger", label: "Danger zone", icon: AlertTriangle },
                ]}
            />
            {tab === "general" && <GeneralTab />}
            {tab === "profile" && <ProfileTab onOpenSecurity={() => setSecurityOpen(true)} />}
            {tab === "team" && (
                <div className="text-fg">
                    <SupabaseTeamView workspaceRole={ctx.role} />
                </div>
            )}
            {tab === "notifications" && (
                <div className="text-fg">
                    <WorkspaceNotificationsSection workspaceRole={ctx.role} />
                </div>
            )}
            {tab === "api" && (
                <div className="text-fg">
                    <SupabaseWebhooksView workspaceRole={ctx.role} />
                </div>
            )}
            {tab === "danger" && <DangerTab role={ctx.role} onOpenSecurity={() => setSecurityOpen(true)} />}
            <AccountSecurityModal isOpen={securityOpen} onClose={() => setSecurityOpen(false)} userEmail={ctx.email || null} workspaceName={ctx.workspaceName || undefined} workspaceRole={ctx.role} />
        </Page>
    );
}

/* ───────── General ───────── */

type General = { name: string; slug: string; website: string; industry: string; timezone: string; currency: string; language: string; dateFormat: string };

function GeneralTab() {
    const [channels, setChannels] = usePersistentState(CHANNELS_KEY, ALL_CHANNELS);
    const onCount = Object.values(channels).filter(Boolean).length;
    const turn = (channel: keyof typeof ALL_CHANNELS, on: boolean) => {
        if (!on && onCount <= 1) return toast("Keep at least one channel on", { tone: "info" });
        setChannels({ [channel]: on });
    };
    const { draft, set, save, reset, dirty } = useDraft<General>("workspace.general", {
        name: "My workspace",
        slug: "my-workspace",
        website: "",
        industry: "B2B SaaS",
        timezone: "Asia/Kolkata",
        currency: "INR",
        language: "English",
        dateFormat: "DD MMM YYYY",
    });
    return (
        <div className="space-y-5">
            <Card title="Company" description="Workspace name, address and timezone are on the Account tab." icon={Building2} accent="#6366F1">
                <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Website">
                        <Input value={draft.website} placeholder="https://yourcompany.com" onChange={(e) => set({ website: e.target.value })} />
                    </Field>
                    <Field label="Industry">
                        <Select value={draft.industry} onChange={(e) => set({ industry: e.target.value })} options={["B2B SaaS", "Agency", "Real Estate", "Education", "Finance", "Healthcare", "E-commerce", "Other"]} />
                    </Field>
                </div>
            </Card>
            <Card title="Channels you use" description="Turning one off hides its pages for everyone in this workspace. It doesn't stop campaigns that are already running." icon={Settings} accent="#3B82F6">
                <div className="space-y-3">
                    <ToggleRow title="Voice" checked={channels.voice} onChange={(v) => turn("voice", v)} />
                    <ToggleRow title="Email" checked={channels.email} onChange={(v) => turn("email", v)} />
                    <ToggleRow title="WhatsApp" checked={channels.whatsapp} onChange={(v) => turn("whatsapp", v)} />
                </div>
            </Card>
            <Card title="Regional" icon={Settings} accent="#3B82F6">
                <div className="grid gap-4 md:grid-cols-3">
                    <Field label="Currency">
                        <Select value={draft.currency} onChange={(e) => set({ currency: e.target.value })} options={["INR", "USD", "AED", "QAR", "GBP", "EUR"]} />
                    </Field>
                    <Field label="Language">
                        <Select value={draft.language} onChange={(e) => set({ language: e.target.value })} options={["English", "Hindi", "Arabic"]} />
                    </Field>
                    <Field label="Date format">
                        <Select value={draft.dateFormat} onChange={(e) => set({ dateFormat: e.target.value })} options={["DD MMM YYYY", "MM/DD/YYYY", "YYYY-MM-DD"]} />
                    </Field>
                </div>
            </Card>
            <SaveBar onSave={() => (save(), toast("Workspace saved"))} onReset={dirty ? reset : undefined} note={dirty ? "You have unsaved changes." : undefined} />
            <Link
                href="/dashboard/email?tab=settings&section=blocklist"
                className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 transition-colors hover:border-tint/[0.18] hover:bg-surface-2"
            >
                <span className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand/10 text-brand">
                        <Ban size={15} />
                    </span>
                    <span>
                        <span className="block text-[13px] font-semibold text-fg">Email settings</span>
                        <span className="block text-[12px] text-fg-3">Blocklist, mailbox health and email audit logs</span>
                    </span>
                </span>
                <ArrowUpRight size={15} className="text-fg-3" />
            </Link>
        </div>
    );
}

/* ───────── Account ───────── */

function ProfileTab({ onOpenSecurity }: { onOpenSecurity: () => void }) {
    const [email, setEmail] = useState("");
    useEffect(() => {
        fetch("/api/auth/session")
            .then((r) => r.json())
            .then((d) => setEmail(d.email ?? ""))
            .catch(() => {});
    }, []);
    const [marketing, setMarketing] = useState<boolean | null>(null);
    useEffect(() => {
        getMarketingConsent().then(setMarketing).catch(() => {});
    }, []);
    const changeMarketing = async (v: boolean) => {
        setMarketing(v);
        const r = await setMarketingConsent(v).catch(() => ({ success: false }));
        if (r.success) toast(v ? "Marketing emails on" : "Marketing emails off");
        else {
            setMarketing(!v);
            toast("Could not save your choice", { tone: "error" });
        }
    };
    return (
        <div className="space-y-5">
            <div className="text-fg">
                <SupabaseProfileView
                    onOpenSecurityModal={onOpenSecurity}
                    onSignOut={signOutEverywhere}
                    onManageBilling={() => window.location.assign("/dashboard/billing")}
                />
            </div>
            <Card
                title="Password"
                icon={KeyRound}
                accent="#F59E0B"
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        disabled={!email}
                        onClick={async () => {
                            const fd = new FormData();
                            fd.set("email", email);
                            const res: { success?: boolean; error?: string } = await forgotPassword(null, fd);
                            if (res.success) toast("Reset link sent", { description: email });
                            else toast(res.error ?? "Could not start reset", { tone: "error" });
                        }}
                    >
                        Change password
                    </Button>
                }
            >
                <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>We&apos;ll email you a secure link to set a new password.</p>
            </Card>
            {marketing !== null && (
                <Card title="Privacy and consent" icon={Mail} accent="#3B82F6">
                    <div className="-my-3">
                        <ToggleRow title="Product news and offers" description="Optional. Security, billing and account emails are sent either way." checked={marketing} onChange={changeMarketing} />
                    </div>
                    <p className="mt-4 text-[12.5px]" style={{ color: "var(--text-3)" }}>
                        <a href="/legal" className="underline">Policies</a> · <a href="/privacy-center" className="underline">Request your data or its deletion</a>
                    </p>
                </Card>
            )}
        </div>
    );
}

/* ───────── Danger zone ───────── */

function DangerTab({ role, onOpenSecurity }: { role: WorkspaceRole; onOpenSecurity: () => void }) {
    const [confirm, setConfirm] = useState("");
    const [wipe, setWipe] = useState("");
    const [wiping, setWiping] = useState(false);
    const [providers, setProviders] = useState(false);
    const erase = async () => {
        setWiping(true);
        try {
            const r = await fetch("/api/workspace/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: wipe, providers }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || "Could not erase the workspace");
            const p = d.providers as { agentsRemoved: number; vapiNumbersRemoved: number; twilioNumbersReleased: number; notes: string[] } | null;
            toast("Workspace erased", { description: p ? `Removed ${p.agentsRemoved} agent(s), ${p.vapiNumbersRemoved} Vapi number(s) and released ${p.twilioNumbersReleased} Twilio number(s).${p.notes.length ? ` ${p.notes.join(" ")}` : ""}` : "Everything was removed. You start fresh.", tone: "info" });
            setTimeout(() => window.location.assign("/dashboard"), p?.notes.length ? 6000 : 800);
        } catch (e) {
            toast("Could not erase", { description: (e as Error).message, tone: "error" });
            setWiping(false);
        }
    };
    const canExport = role === "owner" || role === "admin";
    return (
        <Card title="Danger zone" icon={AlertTriangle} accent="#EF4444">
            <div className="space-y-4">
                <div className="glass-inset flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <p className="text-[13px] font-semibold text-fg">Export workspace data</p>
                        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
                            {canExport ? "Download this workspace's records (no passwords or keys) as a JSON file." : "Only a workspace owner or admin can export data."}
                        </p>
                    </div>
                    <Button variant="secondary" size="sm" icon={Download} disabled={!canExport} onClick={() => window.location.assign("/api/email/workspace/export")}>
                        Download export
                    </Button>
                </div>
                <div className="glass-inset flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <p className="text-[13px] font-semibold text-fg">Sessions, 2FA and deleting the workspace</p>
                        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>Sign out on every device, turn on two-step sign-in, or delete this workspace for good (owner only).</p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={onOpenSecurity}>
                        Open security
                    </Button>
                </div>
                <div className="flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-end sm:justify-between" style={{ background: "rgba(239,68,68,0.06)", border: "1px solid rgba(239,68,68,0.22)" }}>
                    <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold text-fg">Reset local workspace settings</p>
                        <p className="mb-3 text-[12px]" style={{ color: "var(--text-3)" }}>Clears this workspace's saved channel settings (email, WhatsApp, team, billing view, tickets). Agents, leads, calls and connected keys are kept. Type RESET to confirm.</p>
                        <Input className="max-w-[200px]" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="RESET" />
                    </div>
                    <Button
                        variant="danger"
                        size="sm"
                        icon={Trash2}
                        disabled={confirm !== "RESET"}
                        onClick={() => {
                            fetch("/api/workspace/settings", { method: "DELETE" })
                                .then(async (r) => {
                                    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Reset failed");
                                    toast("Workspace settings reset", { tone: "info" });
                                    setTimeout(() => window.location.reload(), 600);
                                })
                                .catch((e: Error) => toast("Could not reset", { description: e.message, tone: "error" }));
                        }}
                    >
                        Reset settings
                    </Button>
                </div>
                <div className="flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-end sm:justify-between" style={{ background: "rgba(239,68,68,0.06)", border: "1px solid rgba(239,68,68,0.22)" }}>
                    <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold text-fg">Erase everything and start fresh</p>
                        <p className="mb-3 text-[12px]" style={{ color: "var(--text-3)" }}>
                            Permanently erases this workspace&apos;s agents, campaigns, leads, calls and recordings, knowledge base, e-mail accounts and sequences, settings and every saved API key (Vapi, Twilio, Dialnexa, Maqsam, AI keys). The voice guide starts again from the first question. Your plan, billing history and support tickets are kept. Assistants and numbers in your own provider accounts are kept unless you tick the box below. Only the workspace owner can do this. Type ERASE EVERYTHING to confirm.
                        </p>
                        <Checkbox className="mb-3 max-w-xl" checked={providers} onChange={setProviders} label="Also clear my provider accounts" description="Removes the agents ScalePods created and every phone number from my Vapi account, and releases the Twilio numbers connected to Vapi (their rental ends and they cannot be got back). Numbers bought in Dialnexa cannot be released from here, so they stay there." />
                        <Input className="max-w-[260px]" value={wipe} onChange={(e) => setWipe(e.target.value)} placeholder="ERASE EVERYTHING" />
                    </div>
                    <Button variant="danger" size="sm" icon={Trash2} loading={wiping} disabled={wipe !== "ERASE EVERYTHING"} onClick={erase}>
                        Erase everything
                    </Button>
                </div>
            </div>
        </Card>
    );
}
