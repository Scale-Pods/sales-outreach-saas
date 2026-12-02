"use client";

import { useEffect, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { SiMeta } from "react-icons/si";
import {
    ArrowLeft, ArrowRight, BadgeCheck, BookOpen, Bot, Building2, Check, CheckCheck, ExternalLink, FileText, Link2, MessageSquareText, Phone, Plug, Plus,
    RefreshCw, Send, Trash2, Unplug, Workflow,
} from "lucide-react";
import {
    Badge, Button, Callout, Card, ChoiceCard, CopyField, EmptyState, Field, Input, Modal, Page, PageHeader, ProviderTile, SaveBar, SecretInput, Select, StatCard,
    Stepper, Tabs, Textarea, fmtDate, toast,
} from "@/components/saas/ui";
import { KnowledgeBase } from "@/components/saas/knowledge-base";
import { AiPrompts } from "@/components/saas/ai-prompts";
import { AutomationPanel } from "@/components/saas/automation";
import { useDraft, usePersistentState, uid } from "@/lib/saas/store";
import { getIntegration, useCredentials } from "@/lib/saas/integrations";

const ACCENT = "#34D399";
type TabKey = "connection" | "templates" | "kb" | "ai" | "automation";

type Connection = {
    status: "disconnected" | "connected";
    provider: "meta_whatsapp";
    step: number;
    verifyToken: string;
    displayName: string;
    phone: string;
    connectedAt: string;
};
const DEFAULT_CONN: Connection = { status: "disconnected", provider: "meta_whatsapp", step: 1, verifyToken: "", displayName: "", phone: "", connectedAt: "" };

const PROVIDERS = [
    { id: "meta_whatsapp" as const, name: "Meta Cloud API", sub: "Direct from Meta · lowest cost · recommended", icon: SiMeta, color: "#0866FF" },
];

export default function WhatsAppSettingsPage() {
    const [tab, setTab] = useState<TabKey>("connection");
    useEffect(() => {
        const h = window.location.hash.replace("#", "") as TabKey;
        if (["connection", "templates", "kb", "ai", "automation"].includes(h)) setTab(h);
    }, []);
    const go = (t: TabKey) => {
        setTab(t);
        history.replaceState(null, "", `#${t}`);
    };

    return (
        <Page>
            <PageHeader
                icon={FaWhatsapp}
                accent={ACCENT}
                eyebrow="WhatsApp · Settings"
                title="WhatsApp channel setup"
                description="Connect the WhatsApp Business API, manage message templates and configure how the AI replies to customers."
            />
            <Tabs
                value={tab}
                onChange={go}
                tabs={[
                    { value: "connection", label: "Connection", icon: Plug },
                    { value: "templates", label: "Templates", icon: MessageSquareText },
                    { value: "kb", label: "Knowledge base", icon: BookOpen },
                    { value: "ai", label: "AI prompts & triggers", icon: Bot },
                    { value: "automation", label: "n8n automation", icon: Workflow },
                ]}
            />
            {tab === "connection" && <ConnectionTab />}
            {tab === "templates" && <TemplatesTab />}
            {tab === "kb" && <KnowledgeBase channel="whatsapp" accent={ACCENT} />}
            {tab === "ai" && <AiPrompts channel="whatsapp" accent={ACCENT} />}
            {tab === "automation" && <AutomationPanel channel="whatsapp" accent={ACCENT} />}
        </Page>
    );
}

/* ───────────────────────── Connection wizard ───────────────────────── */

function randomToken() {
    const a = new Uint8Array(12);
    crypto.getRandomValues(a);
    return "sp_verify_" + Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

function ConnectionTab() {
    const [conn, patch] = usePersistentState<Connection>("whatsapp.connection", DEFAULT_CONN);
    const { records, connect, disconnect } = useCredentials();
    const [values, setValues] = useState<Record<string, string>>({});
    const [origin, setOrigin] = useState("https://app.scalepods.co");
    const [testTo, setTestTo] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => setOrigin(window.location.origin), []);
    useEffect(() => setValues(records[conn.provider]?.values ?? {}), [conn.provider, records]);
    useEffect(() => {
        if (!conn.verifyToken) patch({ verifyToken: randomToken() });
    }, [conn.verifyToken, patch]);

    const integration = getIntegration("meta_whatsapp")!;
    const step = Math.min(3, Math.max(1, conn.step));

    if (conn.status === "connected") return <ConnectedView conn={conn} onDisconnect={() => {
        disconnect(conn.provider).catch((e: Error) => toast("Could not remove the credentials", { description: e.message, tone: "error" }));
        patch({ ...DEFAULT_CONN, verifyToken: conn.verifyToken });
        toast("WhatsApp disconnected", { tone: "info" });
    }} />;

    const saved = records[conn.provider];
    // a secret already saved in Vault counts as filled (blank = keep it)
    const missing = integration.fields.filter((f) => f.required && !values[f.key]?.trim() && !saved?.masked?.[f.key]);

    return (
        <div className="space-y-5">
            <Card>
                <Stepper steps={["Meta API credentials", "Webhook", "Verify & go live"]} current={step - 1} onStep={(i) => i + 1 <= step && patch({ step: i + 1 })} />
            </Card>

            {step === 1 && (
                <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                    <Card title={`${integration.name} credentials`} description="Paste the values from your provider dashboard." icon={integration.icon} accent={integration.color}>
                        <div className="grid gap-4 md:grid-cols-2">
                            <Field label="Display name" hint="Shown to customers in WhatsApp.">
                                <Input value={conn.displayName} placeholder="ScalePods" onChange={(e) => patch({ displayName: e.target.value })} />
                            </Field>
                            <Field label="WhatsApp phone number">
                                <Input value={conn.phone} placeholder="+91 98765 43210" onChange={(e) => patch({ phone: e.target.value })} />
                            </Field>
                            {integration.fields.map((f) => (
                                <Field key={f.key} label={f.label} required={f.required} className={f.type === "secret" ? "md:col-span-2" : undefined}>
                                    {f.type === "secret" ? (
                                        <SecretInput value={values[f.key] ?? ""} placeholder={saved?.masked?.[f.key] ? `Saved: ${saved.masked[f.key]} (leave blank to keep)` : f.placeholder} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} />
                                    ) : (
                                        <Input mono value={values[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))} />
                                    )}
                                </Field>
                            ))}
                        </div>
                        <div className="mt-5 flex justify-end">
                            <Button
                                variant="primary"
                                iconRight={ArrowRight}
                                onClick={() => {
                                    if (missing.length || !conn.phone.trim()) {
                                        toast("Complete the required fields", { description: missing.map((m) => m.label).join(", ") || "Phone number", tone: "error" });
                                        return;
                                    }
                                    connect(conn.provider, values, conn.phone)
                                        .then(() => patch({ step: 2 }))
                                        .catch((e: Error) => toast("Could not save the credentials", { description: e.message, tone: "error" }));
                                }}
                            >
                                Save & continue
                            </Button>
                        </div>
                    </Card>
                    <Card title="Where to find these" icon={FileText} accent="#93C5FD">
                        <ol className="space-y-3 text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                            {(conn.provider === "meta_whatsapp"
                                ? [
                                      "Open developers.facebook.com → My Apps → your Business app.",
                                      "WhatsApp → API Setup: copy the Phone number ID and WhatsApp Business Account ID.",
                                      "Business Settings → System users → generate a permanent token with whatsapp_business_messaging and whatsapp_business_management.",
                                      "App settings → Basic: copy the App ID and App secret.",
                                  ]
                                : []
                            ).map((s, i) => (
                                <li key={i} className="flex gap-3">
                                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold" style={{ background: "rgba(52,211,153,0.15)", color: ACCENT }}>
                                        {i + 1}
                                    </span>
                                    <span>{s}</span>
                                </li>
                            ))}
                        </ol>
                    </Card>
                </div>
            )}

            {step === 2 && (
                <Card title="Configure the webhook" description="This lets ScalePods receive incoming messages and delivery receipts in real time." icon={Link2} accent={ACCENT}>
                    <div className="grid gap-5 lg:grid-cols-2">
                        <div className="space-y-4">
                            <CopyField label="Callback URL" value={`${origin}/api/webhooks/whatsapp`} />
                            <div className="min-w-0">
                                <span className="sp-label">Verify token</span>
                                <div className="flex gap-2">
                                    <div className="min-w-0 flex-1">
                                        <CopyField value={conn.verifyToken} />
                                    </div>
                                    <Button variant="secondary" icon={RefreshCw} aria-label="Regenerate token" onClick={() => patch({ verifyToken: randomToken() })} />
                                </div>
                            </div>
                        </div>
                        <div className="glass-inset rounded-xl p-4">
                            <p className="sp-eyebrow mb-3">In your provider dashboard</p>
                            <ol className="space-y-2.5 text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                                {[
                                    "Go to WhatsApp → Configuration → Webhook and click Edit.",
                                    "Paste the Callback URL and Verify token, then Verify and save.",
                                    "Under Webhook fields, subscribe to messages and message_template_status_update.",
                                ].map((s, i) => (
                                    <li key={i} className="flex gap-3">
                                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold" style={{ background: "rgba(52,211,153,0.15)", color: ACCENT }}>
                                            {i + 1}
                                        </span>
                                        <span>{s}</span>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    </div>
                    <div className="mt-5 flex justify-between">
                        <Button variant="ghost" icon={ArrowLeft} onClick={() => patch({ step: 1 })}>
                            Back
                        </Button>
                        <Button variant="primary" iconRight={ArrowRight} onClick={() => patch({ step: 3 })}>
                            I&apos;ve added the webhook
                        </Button>
                    </div>
                </Card>
            )}

            {step === 3 && (
                <Card title="Verify & go live" description="Send a test message to your own WhatsApp to confirm everything works." icon={Send} accent={ACCENT}>
                    <div className="grid gap-5 lg:grid-cols-2">
                        <div className="space-y-4">
                            <Field label="Send test message to" hint="The recipient must have messaged your number in the last 24h, or use an approved template.">
                                <Input value={testTo} placeholder="+91 98765 43210" onChange={(e) => setTestTo(e.target.value)} />
                            </Field>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    variant="secondary"
                                    icon={Send}
                                    loading={busy}
                                    onClick={() => {
                                        if (!testTo.trim()) return toast("Enter a phone number", { tone: "error" });
                                        setBusy(true);
                                        setTimeout(() => {
                                            setBusy(false);
                                            toast("Test message queued", { description: `hello_world → ${testTo}` });
                                        }, 900);
                                    }}
                                >
                                    Send test
                                </Button>
                                <Button
                                    variant="success"
                                    icon={Check}
                                    onClick={() => {
                                        patch({ status: "connected", connectedAt: new Date().toISOString() });
                                        toast("WhatsApp is live", { description: conn.phone });
                                    }}
                                >
                                    Finish setup
                                </Button>
                            </div>
                        </div>
                        <div className="glass-inset space-y-2.5 rounded-xl p-4">
                            {[
                                { k: "Provider", v: integration.name },
                                { k: "Number", v: conn.phone || "—" },
                                { k: "Display name", v: conn.displayName || "—" },
                                { k: "Credentials", v: records[conn.provider] ? "Saved" : "Missing" },
                            ].map((r) => (
                                <div key={r.k} className="flex items-center justify-between gap-3 text-[12.5px]">
                                    <span style={{ color: "var(--text-3)" }}>{r.k}</span>
                                    <span className="truncate font-medium text-white">{r.v}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                    <div className="mt-5">
                        <Button variant="ghost" icon={ArrowLeft} onClick={() => patch({ step: 2 })}>
                            Back
                        </Button>
                    </div>
                </Card>
            )}
        </div>
    );
}

type Profile = { about: string; description: string; category: string; email: string; website: string; address: string };

function ConnectedView({ conn, onDisconnect }: { conn: Connection; onDisconnect: () => void }) {
    const { draft, set, save, reset, dirty } = useDraft<Profile>("whatsapp.profile", {
        about: "Typically replies within minutes",
        description: "",
        category: "Professional Services",
        email: "",
        website: "",
        address: "",
    });
    const p = PROVIDERS[0];
    return (
        <div className="space-y-5">
            <div className="glass relative overflow-hidden rounded-2xl p-5">
                <div className="pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full" style={{ background: ACCENT, opacity: 0.16, filter: "blur(50px)" }} />
                <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                    <div className="flex items-center gap-4">
                        <ProviderTile icon={FaWhatsapp} color={ACCENT} size={52} />
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <p className="text-[18px] font-semibold tracking-[-0.02em] text-white">{conn.displayName || "WhatsApp Business"}</p>
                                <BadgeCheck size={17} style={{ color: ACCENT }} />
                            </div>
                            <p className="mt-0.5 text-[13px]" style={{ color: "var(--text-2)" }}>
                                {conn.phone} · via {p.name}
                            </p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="green" dot>Live</Badge>
                        <Button variant="secondary" size="sm" icon={ExternalLink} onClick={() => window.open("https://business.facebook.com/wa/manage/phone-numbers/", "_blank")}>
                            WhatsApp Manager
                        </Button>
                        <Button variant="danger" size="sm" icon={Unplug} onClick={onDisconnect}>
                            Disconnect
                        </Button>
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Quality rating" value="High" hint="Based on recent feedback" icon={CheckCheck} accent={ACCENT} />
                <StatCard label="Messaging limit" value="1K" hint="Business-initiated / 24h" icon={Send} accent="#818CF8" />
                <StatCard label="Name status" value="Approved" hint="Display name review" icon={BadgeCheck} accent="#60A5FA" />
                <StatCard label="Connected" value={fmtDate(conn.connectedAt)} hint="Webhook active" icon={Phone} accent="#F59E0B" />
            </div>

            <Card title="Business profile" description="Customers see this when they open your profile in WhatsApp." icon={Building2} accent={ACCENT}>
                <div className="grid gap-4 md:grid-cols-2">
                    <Field label="About" aside={`${draft.about.length}/139`}>
                        <Input maxLength={139} value={draft.about} onChange={(e) => set({ about: e.target.value })} />
                    </Field>
                    <Field label="Category">
                        <Select value={draft.category} onChange={(e) => set({ category: e.target.value })} options={["Professional Services", "Education", "Finance", "Real Estate", "Retail", "Travel", "Health", "Other"]} />
                    </Field>
                    <Field label="Description" className="md:col-span-2" aside={`${draft.description.length}/512`}>
                        <Textarea maxLength={512} rows={3} value={draft.description} onChange={(e) => set({ description: e.target.value })} />
                    </Field>
                    <Field label="Email">
                        <Input value={draft.email} placeholder="hello@yourcompany.com" onChange={(e) => set({ email: e.target.value })} />
                    </Field>
                    <Field label="Website">
                        <Input value={draft.website} placeholder="https://yourcompany.com" onChange={(e) => set({ website: e.target.value })} />
                    </Field>
                    <Field label="Address" className="md:col-span-2">
                        <Input value={draft.address} onChange={(e) => set({ address: e.target.value })} />
                    </Field>
                </div>
            </Card>
            <SaveBar
                onSave={() => {
                    save();
                    toast("Business profile saved");
                }}
                onReset={dirty ? reset : undefined}
                note={dirty ? "You have unsaved changes." : undefined}
            />
        </div>
    );
}

/* ───────────────────────── Templates ───────────────────────── */

type Template = {
    id: string;
    name: string;
    category: "MARKETING" | "UTILITY" | "AUTHENTICATION";
    language: string;
    header: string;
    body: string;
    footer: string;
    buttons: { type: "QUICK_REPLY" | "URL"; text: string; url?: string }[];
    status: "PENDING" | "APPROVED" | "REJECTED" | "DRAFT";
    createdAt: string;
};

const EXAMPLES: Omit<Template, "id" | "status" | "createdAt">[] = [
    {
        name: "intro_offer",
        category: "MARKETING",
        language: "en",
        header: "Quick question, {{1}}",
        body: "Hi {{1}}, I'm reaching out from {{2}}. We help teams like yours book 3x more meetings with AI outreach. Would a 15-minute walkthrough this week be useful?",
        footer: "Reply STOP to opt out",
        buttons: [
            { type: "QUICK_REPLY", text: "Yes, let's talk" },
            { type: "QUICK_REPLY", text: "Not now" },
        ],
    },
    {
        name: "meeting_reminder",
        category: "UTILITY",
        language: "en",
        header: "",
        body: "Hi {{1}}, a reminder that your call with {{2}} is scheduled for {{3}}. Reply here if you need to reschedule.",
        footer: "",
        buttons: [{ type: "URL", text: "Join meeting", url: "https://meet.google.com/" }],
    },
    {
        name: "follow_up_nudge",
        category: "MARKETING",
        language: "en",
        header: "",
        body: "Hi {{1}}, just floating this back to the top — happy to share a short case study from a company similar to {{2}}. Interested?",
        footer: "",
        buttons: [{ type: "QUICK_REPLY", text: "Send it" }],
    },
];

const STATUS_TONE = { APPROVED: "green", PENDING: "amber", REJECTED: "red", DRAFT: "slate" } as const;

function TemplatesTab() {
    const [store, patch] = usePersistentState<{ items: Template[] }>("whatsapp.templates", { items: [] });
    const [editing, setEditing] = useState<Template | null>(null);

    const blank = (): Template => ({ id: uid("tpl"), name: "", category: "MARKETING", language: "en", header: "", body: "", footer: "", buttons: [], status: "DRAFT", createdAt: new Date().toISOString() });

    return (
        <div className="space-y-5">
            <Card
                title="Message templates"
                description="Business-initiated messages outside the 24-hour window must use a Meta-approved template."
                icon={MessageSquareText}
                accent={ACCENT}
                actions={
                    <Button variant="primary" size="sm" icon={Plus} onClick={() => setEditing(blank())}>
                        New template
                    </Button>
                }
            >
                {store.items.length === 0 ? (
                    <div className="space-y-4">
                        <EmptyState icon={MessageSquareText} title="No templates yet" description="Create one from scratch or start from an example below." />
                        <div className="grid gap-3 md:grid-cols-3">
                            {EXAMPLES.map((ex) => (
                                <ChoiceCard key={ex.name} accent={ACCENT} onClick={() => setEditing({ ...blank(), ...ex })}>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="truncate font-mono text-[12.5px] font-semibold text-white">{ex.name}</span>
                                        <Badge tone={ex.category === "UTILITY" ? "blue" : "violet"}>{ex.category.toLowerCase()}</Badge>
                                    </div>
                                    <p className="mt-2 line-clamp-3 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>{ex.body}</p>
                                </ChoiceCard>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        {store.items.map((t) => (
                            <div key={t.id} className="glass-inset flex flex-col rounded-xl p-4">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="truncate font-mono text-[12.5px] font-semibold text-white">{t.name}</span>
                                    <Badge tone={STATUS_TONE[t.status]} dot>
                                        {t.status.toLowerCase()}
                                    </Badge>
                                </div>
                                <p className="mt-1 text-[11px] uppercase tracking-[0.08em]" style={{ color: "var(--text-3)" }}>
                                    {t.category} · {t.language}
                                </p>
                                <p className="mt-3 line-clamp-3 flex-1 text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>{t.body}</p>
                                <div className="mt-4 flex justify-end gap-1">
                                    <Button variant="ghost" size="sm" onClick={() => setEditing(t)}>
                                        Edit
                                    </Button>
                                    <Button variant="ghost" size="sm" icon={Trash2} aria-label="Delete" onClick={() => patch((prev) => ({ items: prev.items.filter((x) => x.id !== t.id) }))} />
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </Card>
            <TemplateEditor
                template={editing}
                onClose={() => setEditing(null)}
                onSave={(t) => {
                    patch((prev) => ({ items: prev.items.some((x) => x.id === t.id) ? prev.items.map((x) => (x.id === t.id ? t : x)) : [t, ...prev.items] }));
                    toast(t.status === "PENDING" ? "Submitted for Meta review" : "Template saved as draft", { description: t.name });
                    setEditing(null);
                }}
            />
        </div>
    );
}

function renderVars(s: string) {
    const samples = ["Priya", "Northline Labs", "Thu 4:00 PM"];
    return s.replace(/\{\{(\d+)\}\}/g, (_, n) => samples[Number(n) - 1] ?? `{{${n}}}`);
}

function TemplateEditor({ template, onClose, onSave }: { template: Template | null; onClose: () => void; onSave: (t: Template) => void }) {
    const [t, setT] = useState<Template | null>(template);
    useEffect(() => setT(template), [template]);
    if (!t) return null;
    const up = (p: Partial<Template>) => setT((s) => (s ? { ...s, ...p } : s));
    const validName = /^[a-z0-9_]{3,60}$/.test(t.name);
    const ok = validName && t.body.trim().length > 0;

    return (
        <Modal
            open={!!template}
            onClose={onClose}
            width={920}
            title={template && template.name ? "Edit template" : "New message template"}
            description="Use {{1}}, {{2}}… for variables. Meta usually reviews templates within minutes."
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="secondary" disabled={!validName} onClick={() => onSave({ ...t, status: "DRAFT" })}>
                        Save draft
                    </Button>
                    <Button variant="primary" icon={Send} disabled={!ok} onClick={() => onSave({ ...t, status: "PENDING" })}>
                        Submit for review
                    </Button>
                </>
            }
        >
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
                <div className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="Name" required className="sm:col-span-3" hint={!t.name || validName ? "Lowercase letters, numbers and underscores." : "Only a–z, 0–9 and _ (3–60 chars)."}>
                            <Input mono value={t.name} placeholder="intro_offer" onChange={(e) => up({ name: e.target.value.toLowerCase().replace(/\s+/g, "_") })} />
                        </Field>
                        <Field label="Category">
                            <Select value={t.category} onChange={(e) => up({ category: e.target.value as Template["category"] })} options={["MARKETING", "UTILITY", "AUTHENTICATION"]} />
                        </Field>
                        <Field label="Language" className="sm:col-span-2">
                            <Select
                                value={t.language}
                                onChange={(e) => up({ language: e.target.value })}
                                options={[
                                    { value: "en", label: "English" },
                                    { value: "en_US", label: "English (US)" },
                                    { value: "ar", label: "Arabic" },
                                    { value: "hi", label: "Hindi" },
                                    { value: "es", label: "Spanish" },
                                ]}
                            />
                        </Field>
                    </div>
                    <Field label="Header (optional)" aside={`${t.header.length}/60`}>
                        <Input maxLength={60} value={t.header} onChange={(e) => up({ header: e.target.value })} />
                    </Field>
                    <Field label="Body" required aside={`${t.body.length}/1024`}>
                        <Textarea maxLength={1024} rows={5} value={t.body} onChange={(e) => up({ body: e.target.value })} />
                    </Field>
                    <Field label="Footer (optional)" aside={`${t.footer.length}/60`}>
                        <Input maxLength={60} value={t.footer} onChange={(e) => up({ footer: e.target.value })} />
                    </Field>
                    <div>
                        <div className="mb-2 flex items-center justify-between">
                            <span className="sp-label mb-0">Buttons</span>
                            <div className="flex gap-1.5">
                                <Button size="sm" variant="ghost" icon={Plus} disabled={t.buttons.length >= 3} onClick={() => up({ buttons: [...t.buttons, { type: "QUICK_REPLY", text: "" }] })}>
                                    Quick reply
                                </Button>
                                <Button size="sm" variant="ghost" icon={Plus} disabled={t.buttons.length >= 3} onClick={() => up({ buttons: [...t.buttons, { type: "URL", text: "", url: "" }] })}>
                                    Link
                                </Button>
                            </div>
                        </div>
                        <div className="space-y-2">
                            {t.buttons.map((b, i) => (
                                <div key={i} className="flex gap-2">
                                    <Input
                                        className="min-w-0 flex-1"
                                        maxLength={25}
                                        value={b.text}
                                        placeholder={b.type === "URL" ? "Button label" : "Quick reply"}
                                        onChange={(e) => up({ buttons: t.buttons.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })}
                                    />
                                    {b.type === "URL" && (
                                        <Input
                                            className="min-w-0 flex-1"
                                            mono
                                            value={b.url ?? ""}
                                            placeholder="https://"
                                            onChange={(e) => up({ buttons: t.buttons.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })}
                                        />
                                    )}
                                    <Button variant="ghost" icon={Trash2} aria-label="Remove button" onClick={() => up({ buttons: t.buttons.filter((_, j) => j !== i) })} />
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Live phone preview */}
                <div>
                    <span className="sp-label">Preview</span>
                    <div className="overflow-hidden rounded-[28px] border p-2" style={{ borderColor: "rgba(255,255,255,0.12)", background: "#0B141A" }}>
                        <div className="flex items-center gap-2.5 rounded-t-[22px] px-3 py-2.5" style={{ background: "#202C33" }}>
                            <span className="flex h-8 w-8 items-center justify-center rounded-full" style={{ background: "#25D366" }}>
                                <FaWhatsapp size={16} color="#fff" />
                            </span>
                            <div>
                                <p className="text-[12.5px] font-semibold text-white">Your Business</p>
                                <p className="text-[10.5px]" style={{ color: "rgba(255,255,255,0.55)" }}>Business account</p>
                            </div>
                        </div>
                        <div className="min-h-[300px] px-3 py-4" style={{ background: "radial-gradient(circle at 20% 20%, rgba(37,211,102,0.05), transparent 60%), #0B141A" }}>
                            <div className="max-w-[92%] rounded-lg rounded-tl-none p-2.5 shadow" style={{ background: "#202C33" }}>
                                {t.header && <p className="mb-1 text-[12.5px] font-bold text-white">{renderVars(t.header)}</p>}
                                <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed" style={{ color: "#E9EDEF" }}>
                                    {t.body ? renderVars(t.body) : <span style={{ color: "rgba(233,237,239,0.4)" }}>Your message body…</span>}
                                </p>
                                {t.footer && <p className="mt-1.5 text-[11px]" style={{ color: "rgba(233,237,239,0.5)" }}>{t.footer}</p>}
                                <p className="mt-1 text-right text-[10px]" style={{ color: "rgba(233,237,239,0.45)" }}>10:24</p>
                            </div>
                            {t.buttons.length > 0 && (
                                <div className="mt-1 max-w-[92%] space-y-1">
                                    {t.buttons.map((b, i) => (
                                        <div key={i} className="flex items-center justify-center gap-1.5 rounded-lg py-2 text-[12.5px] font-medium" style={{ background: "#202C33", color: "#53BDEB" }}>
                                            {b.type === "URL" && <ExternalLink size={12} />}
                                            {b.text || "Button"}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                    <div className="mt-3">
                        <Callout tone="slate">Sample values are used for variables in the preview.</Callout>
                    </div>
                </div>
            </div>
        </Modal>
    );
}
