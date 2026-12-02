"use client";

import { useEffect, useState } from "react";
import { FaEnvelope, FaMicrosoft } from "react-icons/fa";
import { SiGmail } from "react-icons/si";
import {
    BookOpen, Bot, Check, Clock, Gauge, Globe, Inbox, Mail, MousePointerClick, Pause, Play, Plus, Send, Server, ShieldCheck, Trash2, Workflow, X,
} from "lucide-react";
import {
    Badge, Button, Callout, Card, ChoiceCard, EmptyState, Field, Input, Modal, Page, PageHeader, ProviderTile, SaveBar, SecretInput, Select, Slider, StatCard, Tabs, ToggleRow, cx, toast,
} from "@/components/saas/ui";
import { KnowledgeBase } from "@/components/saas/knowledge-base";
import { AiPrompts } from "@/components/saas/ai-prompts";
import { AutomationPanel } from "@/components/saas/automation";
import { useDraft, usePersistentState, uid } from "@/lib/saas/store";
import { loadCredentials, useCredentials } from "@/lib/saas/integrations";

const ACCENT = "#60A5FA";
type TabKey = "mailboxes" | "kb" | "ai" | "sending" | "automation";

type Mailbox = {
    id: string;
    provider: "gmail" | "outlook" | "smtp";
    email: string;
    fromName: string;
    dailyLimit: number;
    warmup: boolean;
    paused: boolean;
    /** deliverability score measured once sending is live; 0 = not measured yet */
    health: number;
    addedAt: string;
};

export default function EmailSettingsPage() {
    const [tab, setTab] = useState<TabKey>("mailboxes");

    useEffect(() => {
        const h = window.location.hash.replace("#", "") as TabKey;
        if (["mailboxes", "kb", "ai", "sending", "automation"].includes(h)) setTab(h);
    }, []);
    const go = (t: TabKey) => {
        setTab(t);
        history.replaceState(null, "", `#${t}`);
    };

    return (
        <Page>
            <PageHeader
                icon={FaEnvelope}
                accent={ACCENT}
                eyebrow="Email · Settings"
                title="Email channel setup"
                description="Connect sending mailboxes, train the AI on your knowledge base and decide how it replies to every inbound email."
            />
            <Tabs
                value={tab}
                onChange={go}
                tabs={[
                    { value: "mailboxes", label: "Mailboxes", icon: Inbox },
                    { value: "kb", label: "Knowledge base", icon: BookOpen },
                    { value: "ai", label: "AI prompts & triggers", icon: Bot },
                    { value: "sending", label: "Sending rules", icon: Send },
                    { value: "automation", label: "n8n automation", icon: Workflow },
                ]}
            />
            {tab === "mailboxes" && <MailboxesTab />}
            {tab === "kb" && <KnowledgeBase channel="email" accent={ACCENT} />}
            {tab === "ai" && <AiPrompts channel="email" accent={ACCENT} />}
            {tab === "sending" && <SendingTab />}
            {tab === "automation" && <AutomationPanel channel="email" accent={ACCENT} />}
        </Page>
    );
}

/* ───────────────────────── Mailboxes ───────────────────────── */

const PROVIDERS = [
    { id: "gmail" as const, name: "Google Workspace", sub: "Gmail · OAuth", icon: SiGmail, color: "#EA4335" },
    { id: "outlook" as const, name: "Microsoft 365", sub: "Outlook · OAuth", icon: FaMicrosoft, color: "#0078D4" },
    { id: "smtp" as const, name: "SMTP / IMAP", sub: "Any provider", icon: Server, color: "#94A3B8" },
];

function MailboxesTab() {
    const [store, patch] = usePersistentState<{ items: Mailbox[] }>("email.mailboxes", { items: [] });
    const [open, setOpen] = useState(false);
    const [preset, setPreset] = useState<Mailbox["provider"]>("gmail");
    const boxes = store.items;
    const active = boxes.filter((b) => !b.paused);

    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Mailboxes" value={boxes.length} hint={`${active.length} sending`} icon={Inbox} accent={ACCENT} />
                <StatCard label="Daily capacity" value={active.reduce((a, b) => a + b.dailyLimit, 0).toLocaleString("en-US")} hint="emails / day" icon={Gauge} accent="#818CF8" />
                <StatCard label="In warm-up" value={boxes.filter((b) => b.warmup).length} hint="Building reputation" icon={ShieldCheck} accent="#F59E0B" />
                <StatCard
                    label="Avg. health"
                    value={boxes.some((b) => b.health > 0) ? `${Math.round(boxes.filter((b) => b.health > 0).reduce((a, b) => a + b.health, 0) / boxes.filter((b) => b.health > 0).length)}%` : "—"}
                    hint="Deliverability score"
                    icon={Check}
                    accent="#34D399"
                />
            </div>

            <Card
                title="Sending mailboxes"
                description="Campaigns rotate across active mailboxes. Replies are read back over IMAP / API for AI reply triggers."
                icon={Mail}
                accent={ACCENT}
                actions={
                    <Button variant="primary" size="sm" icon={Plus} onClick={() => setOpen(true)}>
                        Add mailbox
                    </Button>
                }
            >
                {boxes.length === 0 ? (
                    <div className="grid gap-3 md:grid-cols-3">
                        {PROVIDERS.map((p) => (
                            <ChoiceCard
                                key={p.id}
                                onClick={() => {
                                    setPreset(p.id);
                                    setOpen(true);
                                }}
                            >
                                <ProviderTile icon={p.icon} color={p.color} />
                                <p className="mt-3 text-[14px] font-semibold text-white">{p.name}</p>
                                <p className="mt-0.5 text-[12px]" style={{ color: "var(--text-3)" }}>{p.sub}</p>
                                <p className="mt-3 inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: "#93C5FD" }}>
                                    <Plus size={13} /> Connect
                                </p>
                            </ChoiceCard>
                        ))}
                    </div>
                ) : (
                    <div className="glass-inset overflow-x-auto rounded-xl">
                        <table className="w-full min-w-[720px] text-left">
                            <thead>
                                <tr className="text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--text-3)" }}>
                                    <th className="px-4 py-3 font-semibold">Mailbox</th>
                                    <th className="px-4 py-3 font-semibold">Status</th>
                                    <th className="px-4 py-3 font-semibold">Daily limit</th>
                                    <th className="px-4 py-3 font-semibold">Health</th>
                                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {boxes.map((b) => {
                                    const p = PROVIDERS.find((x) => x.id === b.provider)!;
                                    return (
                                        <tr key={b.id} className="border-t" style={{ borderColor: "var(--line)" }}>
                                            <td className="px-4 py-3">
                                                <div className="flex items-center gap-3">
                                                    <ProviderTile icon={p.icon} color={p.color} size={32} />
                                                    <div className="min-w-0">
                                                        <p className="truncate text-[13px] font-semibold text-white">{b.email}</p>
                                                        <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>{b.fromName} · {p.name}</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-4 py-3">
                                                <div className="flex flex-wrap gap-1.5">
                                                    {b.paused ? <Badge tone="slate" dot>Paused</Badge> : <Badge tone="green" dot>Active</Badge>}
                                                    {b.warmup && <Badge tone="amber">Warm-up</Badge>}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 text-[13px] tabular-nums text-white">{b.dailyLimit} / day</td>
                                            <td className="px-4 py-3">
                                                {b.health > 0 ? <div className="flex items-center gap-2">
                                                    <div className="h-1.5 w-20 overflow-hidden rounded-full bg-white/10">
                                                        <div className="h-full rounded-full" style={{ width: `${b.health}%`, background: b.health > 85 ? "#34D399" : "#F59E0B" }} />
                                                    </div>
                                                    <span className="text-[12px] tabular-nums" style={{ color: "var(--text-2)" }}>{b.health}%</span>
                                                </div> : <span className="text-[12px]" style={{ color: "var(--text-3)" }}>Not measured yet</span>}
                                            </td>
                                            <td className="px-4 py-3">
                                                <div className="flex justify-end gap-1">
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        icon={b.paused ? Play : Pause}
                                                        aria-label={b.paused ? "Resume" : "Pause"}
                                                        onClick={() => patch((prev) => ({ items: prev.items.map((x) => (x.id === b.id ? { ...x, paused: !x.paused } : x)) }))}
                                                    />
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        icon={Trash2}
                                                        aria-label="Remove"
                                                        onClick={() => {
                                                            patch((prev) => ({ items: prev.items.filter((x) => x.id !== b.id) }));
                                                            if (b.provider === "smtp")
                                                                void fetch(`/api/workspace/credentials?provider=smtp&label=${encodeURIComponent(b.email.trim().toLowerCase())}`, { method: "DELETE" }).then(() => loadCredentials(true));
                                                            toast("Mailbox removed", { tone: "info" });
                                                        }}
                                                    />
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            <DomainHealth />

            <AddMailboxModal
                open={open}
                initial={preset}
                onClose={() => setOpen(false)}
                onAdd={(m) => {
                    patch((prev) => ({ items: [m, ...prev.items] }));
                    toast("Mailbox connected", { description: m.email });
                }}
            />
        </div>
    );
}

function AddMailboxModal({ open, initial, onClose, onAdd }: { open: boolean; initial: Mailbox["provider"]; onClose: () => void; onAdd: (m: Mailbox) => void }) {
    const { connect } = useCredentials();
    const [provider, setProvider] = useState<Mailbox["provider"]>(initial);
    const [f, setF] = useState({ email: "", fromName: "", smtpHost: "", smtpPort: "587", security: "STARTTLS", imapHost: "", imapPort: "993", username: "", password: "", dailyLimit: 40, warmup: true });
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        if (open) {
            setProvider(initial);
            setBusy(false);
        }
    }, [open, initial]);
    const up = (p: Partial<typeof f>) => setF((s) => ({ ...s, ...p }));

    const valid = /\S+@\S+\.\S+/.test(f.email) && f.fromName.trim() && (provider !== "smtp" || (f.smtpHost && f.imapHost && f.password));

    const submit = () => {
        if (!valid) {
            toast("Complete the required fields", { tone: "error" });
            return;
        }
        setBusy(true);
        // each mailbox's login is saved encrypted in Supabase Vault, one entry per mailbox address
        const save =
            provider === "smtp"
                ? connect("smtp", { smtpHost: f.smtpHost, smtpPort: f.smtpPort, imapHost: f.imapHost, username: f.username || f.email, password: f.password }, f.email, f.email.trim().toLowerCase())
                : Promise.resolve();
        save
            .then(() => {
                onAdd({ id: uid("mbx"), provider, email: f.email.trim(), fromName: f.fromName.trim(), dailyLimit: f.dailyLimit, warmup: f.warmup, paused: false, health: 0, addedAt: new Date().toISOString() });
                setF((s) => ({ ...s, email: "", password: "" }));
                onClose();
            })
            .catch((e: Error) => toast("Could not save the mailbox", { description: e.message, tone: "error" }))
            .finally(() => setBusy(false));
    };

    return (
        <Modal
            open={open}
            onClose={onClose}
            width={620}
            title="Add a sending mailbox"
            description="Use a dedicated outreach mailbox (e.g. alex@try-yourcompany.com) to protect your main domain."
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="primary" icon={provider === "smtp" ? Check : undefined} loading={busy} onClick={submit}>
                        {provider === "smtp" ? "Test & connect" : `Continue with ${provider === "gmail" ? "Google" : "Microsoft"}`}
                    </Button>
                </>
            }
        >
            <div className="space-y-5">
                <div className="grid grid-cols-3 gap-2">
                    {PROVIDERS.map((p) => (
                        <button
                            key={p.id}
                            type="button"
                            onClick={() => setProvider(p.id)}
                            className={cx("glass-inset flex flex-col items-center gap-2 rounded-xl px-2 py-3 text-center transition-colors")}
                            style={provider === p.id ? { borderColor: `${ACCENT}AA`, background: `${ACCENT}14` } : undefined}
                        >
                            <p.icon size={18} style={{ color: p.color }} />
                            <span className="text-[12px] font-semibold text-white">{p.name}</span>
                        </button>
                    ))}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Email address" required>
                        <Input value={f.email} placeholder="alex@yourcompany.com" onChange={(e) => up({ email: e.target.value })} />
                    </Field>
                    <Field label="Sender name" required>
                        <Input value={f.fromName} placeholder="Alex from ScalePods" onChange={(e) => up({ fromName: e.target.value })} />
                    </Field>
                </div>

                {provider === "smtp" && (
                    <div className="space-y-4">
                        <div className="sp-eyebrow">Outgoing · SMTP</div>
                        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_110px_140px]">
                            <Field label="SMTP host" required>
                                <Input mono value={f.smtpHost} placeholder="smtp.yourdomain.com" onChange={(e) => up({ smtpHost: e.target.value })} />
                            </Field>
                            <Field label="Port">
                                <Input mono value={f.smtpPort} onChange={(e) => up({ smtpPort: e.target.value })} />
                            </Field>
                            <Field label="Security">
                                <Select value={f.security} onChange={(e) => up({ security: e.target.value })} options={["STARTTLS", "SSL/TLS", "None"]} />
                            </Field>
                        </div>
                        <div className="sp-eyebrow pt-1">Incoming · IMAP (reply detection)</div>
                        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_110px]">
                            <Field label="IMAP host" required>
                                <Input mono value={f.imapHost} placeholder="imap.yourdomain.com" onChange={(e) => up({ imapHost: e.target.value })} />
                            </Field>
                            <Field label="Port">
                                <Input mono value={f.imapPort} onChange={(e) => up({ imapPort: e.target.value })} />
                            </Field>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="Username" hint="Usually the full email address.">
                                <Input value={f.username} placeholder={f.email || "alex@yourcompany.com"} onChange={(e) => up({ username: e.target.value })} />
                            </Field>
                            <Field label="Password / app password" required>
                                <SecretInput value={f.password} onChange={(v) => up({ password: v })} />
                            </Field>
                        </div>
                    </div>
                )}

                <div className="glass-inset rounded-xl px-4 py-1">
                    <div className="py-3">
                        <Field label="Daily sending limit" hint="Start at 30–50 per mailbox and increase gradually.">
                            <Slider value={f.dailyLimit} min={10} max={200} step={5} onChange={(v) => up({ dailyLimit: v })} />
                        </Field>
                    </div>
                    <div className="border-t" style={{ borderColor: "var(--line)" }}>
                        <ToggleRow title="Enable warm-up" description="Gradually ramps volume and exchanges engagement with our warm-up network." checked={f.warmup} onChange={(v) => up({ warmup: v })} />
                    </div>
                </div>
            </div>
        </Modal>
    );
}

type DnsResult = { domain: string; mx: { ok: boolean; value: string | null }; spf: { ok: boolean; value: string | null }; dmarc: { ok: boolean; value: string | null; policy: string | null }; dkim: { ok: boolean; value: string | null; selector: string } };

function DomainHealth() {
    const [saved, patch] = usePersistentState<{ domain: string; selector: string }>("email.domain", { domain: "", selector: "google" });
    const [res, setRes] = useState<DnsResult | null>(null);
    const [busy, setBusy] = useState(false);

    const check = async () => {
        if (!saved.domain.trim()) return;
        setBusy(true);
        try {
            const r = await fetch(`/api/integrations/dns-check?domain=${encodeURIComponent(saved.domain.trim())}&selector=${encodeURIComponent(saved.selector)}`);
            const data = await r.json();
            if (!r.ok) toast(data.error ?? "DNS check failed", { tone: "error" });
            else setRes(data);
        } catch {
            toast("DNS check failed", { tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const rows = res
        ? [
              { k: "MX", ok: res.mx.ok, v: res.mx.value, fix: "Add MX records so replies can be received." },
              { k: "SPF", ok: res.spf.ok, v: res.spf.value, fix: "Add a TXT record: v=spf1 include:_spf.google.com ~all" },
              { k: `DKIM (${res.dkim.selector})`, ok: res.dkim.ok, v: res.dkim.value, fix: "Generate a DKIM key in your mail provider and publish it." },
              { k: "DMARC", ok: res.dmarc.ok, v: res.dmarc.value, fix: "Add TXT at _dmarc: v=DMARC1; p=none; rua=mailto:dmarc@yourdomain.com" },
          ]
        : [];

    return (
        <Card title="Domain health" description="Live DNS check of the records inbox providers use to trust your emails." icon={Globe} accent="#34D399">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px_auto] sm:items-end">
                <Field label="Sending domain">
                    <Input value={saved.domain} placeholder="yourcompany.com" onChange={(e) => patch({ domain: e.target.value })} onKeyDown={(e) => e.key === "Enter" && check()} />
                </Field>
                <Field label="DKIM selector">
                    <Select value={saved.selector} onChange={(e) => patch({ selector: e.target.value })} options={["google", "selector1", "selector2", "default", "k1", "s1", "mail"]} />
                </Field>
                <Button variant="primary" icon={ShieldCheck} loading={busy} onClick={check}>
                    Check DNS
                </Button>
            </div>
            {res && (
                <div className="mt-4 grid gap-2.5 md:grid-cols-2">
                    {rows.map((r) => (
                        <div key={r.k} className="glass-inset flex items-start gap-3 rounded-xl p-3.5">
                            <span
                                className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                                style={{ background: r.ok ? "rgba(16,185,129,0.15)" : "rgba(239,68,68,0.15)", color: r.ok ? "#34D399" : "#F87171" }}
                            >
                                {r.ok ? <Check size={13} /> : <X size={13} />}
                            </span>
                            <div className="min-w-0">
                                <p className="text-[13px] font-semibold text-white">{r.k}</p>
                                <p className="mt-0.5 break-all font-mono text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>{r.ok ? r.v : r.fix}</p>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </Card>
    );
}

/* ───────────────────────── Sending rules ───────────────────────── */

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type SendingRules = {
    days: string[];
    start: string;
    end: string;
    timezone: string;
    minDelay: number;
    maxDelay: number;
    newLeadsPerDay: number;
    trackOpens: boolean;
    trackClicks: boolean;
    trackingDomain: string;
    unsubscribe: boolean;
    unsubscribeText: string;
    stopOnReply: boolean;
    stopOnAutoReply: boolean;
    plainText: boolean;
    bouncePause: number;
};

const DEFAULT_RULES: SendingRules = {
    days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
    start: "09:00",
    end: "17:30",
    timezone: "Asia/Kolkata",
    minDelay: 3,
    maxDelay: 9,
    newLeadsPerDay: 60,
    trackOpens: false,
    trackClicks: true,
    trackingDomain: "",
    unsubscribe: true,
    unsubscribeText: "Not relevant? Reply 'stop' and I won't follow up.",
    stopOnReply: true,
    stopOnAutoReply: false,
    plainText: true,
    bouncePause: 5,
};

function SendingTab() {
    const { draft, set, save, reset, dirty } = useDraft<SendingRules>("email.sending", DEFAULT_RULES);
    return (
        <div className="space-y-5">
            <div className="grid gap-5 lg:grid-cols-2">
                <Card title="Sending schedule" description="Emails only go out inside this window, in the recipient-safe timezone." icon={Clock} accent={ACCENT}>
                    <div className="space-y-4">
                        <Field label="Sending days">
                            <div className="flex flex-wrap gap-1.5">
                                {DAYS.map((d) => {
                                    const on = draft.days.includes(d);
                                    return (
                                        <button
                                            key={d}
                                            type="button"
                                            onClick={() => set({ days: on ? draft.days.filter((x) => x !== d) : [...draft.days, d] })}
                                            className="h-9 w-12 rounded-lg text-[12px] font-semibold transition-colors"
                                            style={{
                                                color: on ? "#fff" : "var(--text-3)",
                                                background: on ? `${ACCENT}30` : "rgba(255,255,255,0.04)",
                                                border: `1px solid ${on ? `${ACCENT}80` : "rgba(255,255,255,0.10)"}`,
                                            }}
                                        >
                                            {d}
                                        </button>
                                    );
                                })}
                            </div>
                        </Field>
                        <div className="grid grid-cols-2 gap-3">
                            <Field label="From">
                                <Input type="time" value={draft.start} onChange={(e) => set({ start: e.target.value })} />
                            </Field>
                            <Field label="To">
                                <Input type="time" value={draft.end} onChange={(e) => set({ end: e.target.value })} />
                            </Field>
                        </div>
                        <Field label="Timezone">
                            <Select value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })} options={["Asia/Kolkata", "Asia/Dubai", "Asia/Qatar", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Singapore"]} />
                        </Field>
                    </div>
                </Card>

                <Card title="Throttling" description="Human-like pacing keeps mailboxes healthy." icon={Gauge} accent="#818CF8">
                    <div className="space-y-5">
                        <Field label="Minimum gap between emails (minutes)">
                            <Slider value={draft.minDelay} min={1} max={30} onChange={(v) => set({ minDelay: Math.min(v, draft.maxDelay) })} />
                        </Field>
                        <Field label="Maximum gap between emails (minutes)">
                            <Slider value={draft.maxDelay} min={1} max={60} onChange={(v) => set({ maxDelay: Math.max(v, draft.minDelay) })} />
                        </Field>
                        <Field label="New leads contacted per day">
                            <Slider value={draft.newLeadsPerDay} min={10} max={500} step={10} onChange={(v) => set({ newLeadsPerDay: v })} />
                        </Field>
                        <Field label="Auto-pause mailbox when bounce rate exceeds">
                            <Slider value={draft.bouncePause} min={1} max={15} onChange={(v) => set({ bouncePause: v })} format={(v) => `${v}%`} />
                        </Field>
                    </div>
                </Card>
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
                <Card title="Tracking" icon={MousePointerClick} accent="#F59E0B">
                    <div className="-my-3 divide-y" style={{ borderColor: "var(--line)" }}>
                        <ToggleRow title="Track opens" description="Adds a tracking pixel. Can reduce inbox placement." checked={draft.trackOpens} onChange={(v) => set({ trackOpens: v })} />
                        <ToggleRow title="Track link clicks" description="Rewrites links through your tracking domain." checked={draft.trackClicks} onChange={(v) => set({ trackClicks: v })} />
                        <ToggleRow title="Send as plain text" description="Plain-text emails look personal and land in Primary more often." checked={draft.plainText} onChange={(v) => set({ plainText: v })} />
                    </div>
                    <Field label="Custom tracking domain" className="mt-4" hint="CNAME this subdomain to track.scalepods.co">
                        <Input value={draft.trackingDomain} placeholder="track.yourcompany.com" onChange={(e) => set({ trackingDomain: e.target.value })} />
                    </Field>
                </Card>

                <Card title="Compliance & stop rules" icon={ShieldCheck} accent="#34D399">
                    <div className="-my-3 divide-y" style={{ borderColor: "var(--line)" }}>
                        <ToggleRow title="Stop sequence on reply" description="Hands the thread to AI reply triggers instead." checked={draft.stopOnReply} onChange={(v) => set({ stopOnReply: v })} />
                        <ToggleRow title="Stop on auto-reply" description="Treat out-of-office replies as a reply." checked={draft.stopOnAutoReply} onChange={(v) => set({ stopOnAutoReply: v })} />
                        <ToggleRow title="Include opt-out line" description="Required in many regions (CAN-SPAM, GDPR)." checked={draft.unsubscribe} onChange={(v) => set({ unsubscribe: v })} />
                    </div>
                    {draft.unsubscribe && (
                        <Field label="Opt-out text" className="mt-4">
                            <Input value={draft.unsubscribeText} onChange={(e) => set({ unsubscribeText: e.target.value })} />
                        </Field>
                    )}
                </Card>
            </div>

            <Callout>Sending rules apply to every campaign on this workspace. Individual campaigns can only be stricter, never looser.</Callout>

            <SaveBar
                onSave={() => {
                    save();
                    toast("Sending rules saved");
                }}
                onReset={dirty ? reset : undefined}
                note={dirty ? "You have unsaved changes." : undefined}
            />
        </div>
    );
}
