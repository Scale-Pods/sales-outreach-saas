"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ArrowUpRight, Bell, Building2, Code2, Copy, KeyRound, Mail, Plug, Plus, Settings, Trash2, UserCircle2, Users } from "lucide-react";
import {
    Badge, Button, Callout, Card, Field, Input, Modal, Page, PageHeader, ProviderTile, SaveBar, Select, Tabs, ToggleRow, fmtDate, toast,
} from "@/components/saas/ui";
import { useDraft, usePersistentState, uid } from "@/lib/saas/store";
import { CHANNEL_META } from "@/lib/saas/channels";
import { forgotPassword } from "@/app/actions/auth";
import { getMarketingConsent, setMarketingConsent } from "@/app/actions/consent";

type TabKey = "general" | "profile" | "team" | "notifications" | "api" | "danger";

export default function SettingsPage() {
    const [tab, setTab] = useState<TabKey>("general");
    useEffect(() => {
        const h = window.location.hash.replace("#", "") as TabKey;
        if (["general", "profile", "team", "notifications", "api", "danger"].includes(h)) setTab(h);
    }, []);
    const go = (t: TabKey) => {
        setTab(t);
        history.replaceState(null, "", `#${t}`);
    };

    return (
        <Page>
            <PageHeader icon={Settings} accent="#6366F1" eyebrow="Workspace" title="Settings" description="Manage your workspace, team, notifications and API access." />
            <Tabs
                value={tab}
                onChange={go}
                tabs={[
                    { value: "general", label: "General", icon: Building2 },
                    { value: "profile", label: "Profile", icon: UserCircle2 },
                    { value: "team", label: "Team", icon: Users },
                    { value: "notifications", label: "Notifications", icon: Bell },
                    { value: "api", label: "API keys", icon: Code2 },
                    { value: "danger", label: "Danger zone", icon: AlertTriangle },
                ]}
            />
            {tab === "general" && <GeneralTab />}
            {tab === "profile" && <ProfileTab />}
            {tab === "team" && <TeamTab />}
            {tab === "notifications" && <NotificationsTab />}
            {tab === "api" && <ApiTab />}
            {tab === "danger" && <DangerTab />}
        </Page>
    );
}

/* ───────── General ───────── */

type General = { name: string; slug: string; website: string; industry: string; timezone: string; currency: string; language: string; dateFormat: string };

function GeneralTab() {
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
            <Card title="Workspace" description="Shown on invoices, emails and the AI's {{company}} variable." icon={Building2} accent="#6366F1">
                <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Company name" required>
                        <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} />
                    </Field>
                    <Field label="Workspace URL" hint={`app.scalepods.co/${draft.slug || "…"}`}>
                        <Input value={draft.slug} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} />
                    </Field>
                    <Field label="Website">
                        <Input value={draft.website} placeholder="https://yourcompany.com" onChange={(e) => set({ website: e.target.value })} />
                    </Field>
                    <Field label="Industry">
                        <Select value={draft.industry} onChange={(e) => set({ industry: e.target.value })} options={["B2B SaaS", "Agency", "Real Estate", "Education", "Finance", "Healthcare", "E-commerce", "Other"]} />
                    </Field>
                </div>
            </Card>
            <Card title="Regional" icon={Settings} accent="#3B82F6">
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                    <Field label="Timezone">
                        <Select value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })} options={["Asia/Kolkata", "Asia/Dubai", "Asia/Qatar", "Europe/London", "America/New_York", "Asia/Singapore"]} />
                    </Field>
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
        </div>
    );
}

/* ───────── Profile ───────── */

function ProfileTab() {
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
    const { draft, set, save, reset, dirty } = useDraft("workspace.profile", { fullName: "", title: "", phone: "" });
    return (
        <div className="space-y-5">
            <Card title="Your profile" icon={UserCircle2} accent="#6366F1">
                <div className="mb-5 flex items-center gap-4">
                    <div className="flex h-14 w-14 items-center justify-center rounded-full text-[20px] font-bold text-white" style={{ background: "#1D5BD6" }}>
                        {(draft.fullName || email || "U")[0].toUpperCase()}
                    </div>
                    <div>
                        <p className="text-[14px] font-semibold text-fg">{draft.fullName || "Add your name"}</p>
                        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>{email || "—"}</p>
                    </div>
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Full name">
                        <Input value={draft.fullName} onChange={(e) => set({ fullName: e.target.value })} />
                    </Field>
                    <Field label="Job title">
                        <Input value={draft.title} placeholder="Head of Sales" onChange={(e) => set({ title: e.target.value })} />
                    </Field>
                    <Field label="Email" hint="Contact support to change your login email.">
                        <Input value={email} disabled />
                    </Field>
                    <Field label="Phone">
                        <Input value={draft.phone} placeholder="+91 98765 43210" onChange={(e) => set({ phone: e.target.value })} />
                    </Field>
                </div>
            </Card>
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
            <SaveBar onSave={() => (save(), toast("Profile saved"))} onReset={dirty ? reset : undefined} note={dirty ? "You have unsaved changes." : undefined} />
        </div>
    );
}

/* ───────── Team ───────── */

type Member = { id: string; email: string; role: "Owner" | "Admin" | "Member" | "Viewer"; status: "active" | "invited"; addedAt: string };

function TeamTab() {
    const [store, patch] = usePersistentState<{ members: Member[] }>("workspace.team", { members: [] });
    const [open, setOpen] = useState(false);
    const [email, setEmail] = useState("");
    const [role, setRole] = useState<Member["role"]>("Member");
    const [me, setMe] = useState("");
    useEffect(() => {
        fetch("/api/auth/session")
            .then((r) => r.json())
            .then((d) => setMe(d.email ?? ""))
            .catch(() => {});
    }, []);

    const members: Member[] = [{ id: "me", email: me || "you", role: "Owner", status: "active", addedAt: "" }, ...store.members];

    return (
        <div className="space-y-5">
            <Card
                title="Team members"
                description="Invite teammates to manage campaigns, inboxes and agents."
                icon={Users}
                accent="#6366F1"
                actions={
                    <Button size="sm" variant="primary" icon={Plus} onClick={() => setOpen(true)}>
                        Invite member
                    </Button>
                }
            >
                <div className="glass-inset overflow-x-auto rounded-xl">
                    <table className="w-full min-w-[560px] text-left">
                        <thead>
                            <tr className="text-[11px] font-medium " style={{ color: "var(--text-3)" }}>
                                <th className="px-4 py-3 font-semibold">Member</th>
                                <th className="px-4 py-3 font-semibold">Role</th>
                                <th className="px-4 py-3 font-semibold">Status</th>
                                <th className="px-4 py-3 text-right font-semibold" />
                            </tr>
                        </thead>
                        <tbody>
                            {members.map((m) => (
                                <tr key={m.id} className="border-t" style={{ borderColor: "var(--line)" }}>
                                    <td className="px-4 py-3">
                                        <div className="flex items-center gap-3">
                                            <span className="flex h-8 w-8 items-center justify-center rounded-full text-[12px] font-bold text-white" style={{ background: "#1D5BD6" }}>
                                                {m.email[0]?.toUpperCase()}
                                            </span>
                                            <span className="text-[13px] font-medium text-fg">{m.email}</span>
                                        </div>
                                    </td>
                                    <td className="px-4 py-3">
                                        {m.role === "Owner" ? (
                                            <Badge tone="violet">Owner</Badge>
                                        ) : (
                                            <Select
                                                className="max-w-[140px]"
                                                value={m.role}
                                                onChange={(e) => patch((p) => ({ members: p.members.map((x) => (x.id === m.id ? { ...x, role: e.target.value as Member["role"] } : x)) }))}
                                                options={["Admin", "Member", "Viewer"]}
                                            />
                                        )}
                                    </td>
                                    <td className="px-4 py-3">{m.status === "active" ? <Badge tone="green" dot>Active</Badge> : <Badge tone="amber" dot>Invited</Badge>}</td>
                                    <td className="px-4 py-3 text-right">
                                        {m.role !== "Owner" && (
                                            <Button variant="ghost" size="sm" icon={Trash2} aria-label="Remove member" onClick={() => patch((p) => ({ members: p.members.filter((x) => x.id !== m.id) }))} />
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Card>
            <Card title="Roles" icon={KeyRound} accent="#3B82F6">
                <div className="grid gap-3 md:grid-cols-3">
                    {[
                        { r: "Admin", d: "Everything except billing ownership and workspace deletion." },
                        { r: "Member", d: "Run campaigns, reply in inboxes, build voice agents." },
                        { r: "Viewer", d: "Read-only access to dashboards, chats and call logs." },
                    ].map((x) => (
                        <div key={x.r} className="glass-inset rounded-xl p-4">
                            <p className="text-[13px] font-semibold text-fg">{x.r}</p>
                            <p className="mt-1 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>{x.d}</p>
                        </div>
                    ))}
                </div>
            </Card>
            <Modal
                open={open}
                onClose={() => setOpen(false)}
                width={460}
                title="Invite a team member"
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setOpen(false)}>
                            Cancel
                        </Button>
                        <Button
                            variant="primary"
                            icon={Mail}
                            disabled={!/\S+@\S+\.\S+/.test(email)}
                            onClick={() => {
                                patch((p) => ({ members: [...p.members, { id: uid("mem"), email: email.trim(), role, status: "invited", addedAt: new Date().toISOString() }] }));
                                toast("Invite added", { description: email });
                                setEmail("");
                                setOpen(false);
                            }}
                        >
                            Send invite
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
                    <Field label="Email address">
                        <Input value={email} placeholder="teammate@company.com" onChange={(e) => setEmail(e.target.value)} />
                    </Field>
                    <Field label="Role">
                        <Select value={role} onChange={(e) => setRole(e.target.value as Member["role"])} options={["Admin", "Member", "Viewer"]} />
                    </Field>
                </div>
            </Modal>
        </div>
    );
}

/* ───────── Notifications ───────── */

function NotificationsTab() {
    const { draft, set, save, reset, dirty } = useDraft("workspace.notifications", {
        hotLead: true,
        handoff: true,
        meetingBooked: true,
        dailyDigest: true,
        weeklyReport: false,
        bounceAlert: true,
        billing: true,
        channel: "email",
    });
    const rows: { k: keyof typeof draft; t: string; d: string }[] = [
        { k: "hotLead", t: "Hot lead detected", d: "A reply or call is classified as highly interested." },
        { k: "handoff", t: "Human handoff requested", d: "The AI escalates a conversation to your team." },
        { k: "meetingBooked", t: "Meeting booked", d: "Any channel books a meeting on your calendar." },
        { k: "bounceAlert", t: "Deliverability alerts", d: "A mailbox is paused for bounces or spam complaints." },
        { k: "dailyDigest", t: "Daily digest", d: "Yesterday's replies, calls and meetings at 9 AM." },
        { k: "weeklyReport", t: "Weekly performance report", d: "Channel performance every Monday." },
        { k: "billing", t: "Billing & usage", d: "Usage reaching 80% of plan limits and payment receipts." },
    ];
    return (
        <div className="space-y-5">
            <Card title="Notify me when…" icon={Bell} accent="#F59E0B">
                <div className="-my-3 divide-y" style={{ borderColor: "var(--line)" }}>
                    {rows.map((r) => (
                        <ToggleRow key={r.k} title={r.t} description={r.d} checked={!!draft[r.k]} onChange={(v) => set({ [r.k]: v } as Partial<typeof draft>)} />
                    ))}
                </div>
            </Card>
            <Card title="Delivery" icon={Mail} accent="#3B82F6">
                <Field label="Send notifications via" className="max-w-xs">
                    <Select
                        value={draft.channel}
                        onChange={(e) => set({ channel: e.target.value })}
                        options={[
                            { value: "email", label: "Email" },
                            { value: "whatsapp", label: "WhatsApp" },
                        ]}
                    />
                </Field>
            </Card>
            <SaveBar onSave={() => (save(), toast("Notification preferences saved"))} onReset={dirty ? reset : undefined} note={dirty ? "You have unsaved changes." : undefined} />
        </div>
    );
}

/* ───────── API keys ───────── */

type ApiKey = { id: string; name: string; prefix: string; createdAt: string };

function ApiTab() {
    const [store, patch] = usePersistentState<{ keys: ApiKey[] }>("workspace.apikeys", { keys: [] });
    const [name, setName] = useState("");
    const [created, setCreated] = useState<string | null>(null);

    const create = () => {
        const bytes = new Uint8Array(24);
        crypto.getRandomValues(bytes);
        const key = "sp_live_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
        patch((p) => ({ keys: [{ id: uid("key"), name: name.trim() || "Untitled key", prefix: key.slice(0, 14), createdAt: new Date().toISOString() }, ...p.keys] }));
        setCreated(key);
        setName("");
    };

    return (
        <div className="space-y-5">
            <Card title="API keys" description="Use these from n8n, Zapier or your backend to push leads and read results." icon={Code2} accent="#6366F1">
                <div className="flex flex-col gap-2 sm:flex-row">
                    <Input className="min-w-0 flex-1" value={name} placeholder="Key name, e.g. n8n production" onChange={(e) => setName(e.target.value)} />
                    <Button variant="primary" icon={Plus} onClick={create}>
                        Create key
                    </Button>
                </div>
                {store.keys.length > 0 && (
                    <div className="glass-inset mt-4 overflow-hidden rounded-xl">
                        {store.keys.map((k, i) => (
                            <div key={k.id} className="flex items-center gap-3 px-4 py-3" style={i ? { borderTop: "1px solid var(--line)" } : undefined}>
                                <KeyRound size={15} style={{ color: "rgb(var(--brand))" }} />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-[13px] font-semibold text-fg">{k.name}</p>
                                    <p className="font-mono text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                        {k.prefix}•••••••• · created {fmtDate(k.createdAt)}
                                    </p>
                                </div>
                                <Button variant="ghost" size="sm" icon={Trash2} aria-label="Revoke key" onClick={() => (patch((p) => ({ keys: p.keys.filter((x) => x.id !== k.id) })), toast("Key revoked", { tone: "info" }))} />
                            </div>
                        ))}
                    </div>
                )}
            </Card>
            <Callout title="Using the API">
                Send <code className="text-brand">Authorization: Bearer sp_live_…</code> with every request. Channel webhooks for n8n are configured on each channel&apos;s Settings → n8n automation tab.
            </Callout>
            <Modal
                open={!!created}
                onClose={() => setCreated(null)}
                width={520}
                title="Copy your new API key"
                description="For security, this is the only time the full key is shown."
                footer={
                    <Button
                        variant="primary"
                        icon={Copy}
                        onClick={() => {
                            navigator.clipboard?.writeText(created ?? "");
                            toast("Key copied");
                            setCreated(null);
                        }}
                    >
                        Copy & close
                    </Button>
                }
            >
                <div className="glass-inset break-all rounded-xl p-4 font-mono text-[12.5px] text-fg">{created}</div>
            </Modal>
        </div>
    );
}

/* ───────── Danger zone ───────── */

function DangerTab() {
    const [confirm, setConfirm] = useState("");
    const [wipe, setWipe] = useState("");
    const [wiping, setWiping] = useState(false);
    const erase = async () => {
        setWiping(true);
        try {
            const r = await fetch("/api/workspace/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: wipe }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || "Could not erase the workspace");
            toast("Workspace erased", { description: "Everything was removed. You start fresh.", tone: "info" });
            setTimeout(() => window.location.assign("/dashboard"), 800);
        } catch (e) {
            toast("Could not erase", { description: (e as Error).message, tone: "error" });
            setWiping(false);
        }
    };
    return (
        <Card title="Danger zone" icon={AlertTriangle} accent="#EF4444">
            <div className="space-y-4">
                <div className="glass-inset flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <p className="text-[13px] font-semibold text-fg">Export workspace data</p>
                        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>Download leads, conversations and call logs as CSV.</p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => toast("Export requested", { description: "We'll email you a download link.", tone: "info" })}>
                        Request export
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
                            Permanently erases this workspace&apos;s agents, campaigns, leads, calls and recordings, knowledge base, e-mail accounts and sequences, settings and every saved API key (Vapi, Twilio, Dialnexa, Maqsam, AI keys). The voice guide starts again from the first question. Your plan, billing history and support tickets are kept. Assistants and numbers in your own provider accounts are not touched. Only the workspace owner can do this. Type ERASE EVERYTHING to confirm.
                        </p>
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
