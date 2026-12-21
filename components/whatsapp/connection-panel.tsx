"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { SiMeta } from "react-icons/si";
import { ExternalLink, MessageSquareText, Plug, Plus, RefreshCw, Send, Unplug, Wrench } from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Field, Input, ProviderTile, Select, SecretInput, StatCard, Textarea, fmtDate, toast } from "@/components/saas/ui";

const ACCENT = "#10B981";

type Connection = {
    id: string;
    provider: "meta_embedded" | "meta_manual";
    status: string;
    waba_id: string;
    phone_number_id: string;
    business_id: string | null;
    display_phone_number: string | null;
    verified_name: string | null;
    webhook_url: string | null;
    quality_rating: string | null;
    messaging_limit_tier: string | null;
    payment: { billing_hub_url?: string; payment_configured?: boolean } & Record<string, unknown>;
    last_error: string | null;
    connected_at: string;
};
type Config = { app_id: string; config_id: string; graph_version: string; is_configured: boolean; platform_line_configured: boolean };
type TemplateRow = { id: string; name: string; language: string; category: string | null; status: string; rejected_reason: string | null; is_custom: boolean; synced_at: string };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json as T;
}

declare global {
    interface Window {
        FB?: any;
        fbAsyncInit?: () => void;
    }
}

function loadFacebookSdk(appId: string, version: string): Promise<void> {
    return new Promise((resolve, reject) => {
        if (window.FB) {
            window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
            return resolve();
        }
        window.fbAsyncInit = () => {
            window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
            resolve();
        };
        const s = document.createElement("script");
        s.src = "https://connect.facebook.net/en_US/sdk.js";
        s.async = true;
        s.defer = true;
        s.crossOrigin = "anonymous";
        s.onerror = () => reject(new Error("Couldn't load Meta's sign-up popup. Check that pop-ups and facebook.com aren't blocked."));
        document.body.appendChild(s);
    });
}

const isFacebookOrigin = (origin: string) => {
    try {
        const h = new URL(origin).hostname;
        return h === "facebook.com" || h.endsWith(".facebook.com");
    } catch {
        return false;
    }
};

/* ───────────────────────── Connection ───────────────────────── */

export function WhatsAppConnectionPanel() {
    const [config, setConfig] = useState<Config | null>(null);
    const [conns, setConns] = useState<Connection[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [manual, setManual] = useState({ waba_id: "", phone_number_id: "", access_token: "" });
    const [showManual, setShowManual] = useState(false);
    const session = useRef<{ waba_id?: string; phone_number_id?: string; business_id?: string }>({});

    const load = useCallback(async () => {
        const [c, list] = await Promise.all([
            api<Config>("/api/integrations/whatsapp/config").catch(() => null),
            api<{ connections: Connection[] }>("/api/integrations/whatsapp").catch(() => ({ connections: [] })),
        ]);
        setConfig(c);
        setConns(list.connections);
    }, []);
    useEffect(() => void load(), [load]);

    // Meta's popup reports the chosen WABA and number through postMessage
    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            if (!isFacebookOrigin(event.origin)) return;
            let data: any = event.data;
            if (typeof data === "string") {
                try {
                    data = JSON.parse(data);
                } catch {
                    return;
                }
            }
            if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
            if (String(data.event || "").startsWith("FINISH")) {
                session.current = { waba_id: data.data?.waba_id, phone_number_id: data.data?.phone_number_id, business_id: data.data?.business_id };
            } else if (data.event === "CANCEL" || data.event === "ERROR") {
                setBusy(false);
                if (data.event === "ERROR") toast("Meta's sign-up reported an error", { description: String(data.data?.error_message || ""), tone: "error" });
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, []);

    const finish = async (body: Record<string, unknown>) => {
        try {
            const out = await api<{ ok: boolean; connection: Connection; warnings: string[] }>("/api/integrations/whatsapp/embedded-signup", { method: "POST", body: JSON.stringify(body) });
            if (out.ok) toast("WhatsApp connected", { description: out.connection.display_phone_number || out.connection.phone_number_id });
            else toast("Connected, but something needs attention", { description: out.connection.last_error || "", tone: "error" });
            await load();
        } catch (e: any) {
            toast("Couldn't connect WhatsApp", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const connectWithMeta = async () => {
        if (!config?.is_configured) return;
        setBusy(true);
        session.current = {};
        try {
            await loadFacebookSdk(config.app_id, config.graph_version);
        } catch (e: any) {
            setBusy(false);
            return toast(e.message, { tone: "error" });
        }
        window.FB.login(
            (response: any) => {
                const code = response?.authResponse?.code;
                if (!code) return setBusy(false);
                // the postMessage with the IDs can land just after the login callback
                setTimeout(() => {
                    const ids = session.current;
                    if (!ids.waba_id || !ids.phone_number_id) {
                        setBusy(false);
                        return toast("Meta didn't share which number you picked", { description: "Finish every step in the popup, or use the manual form below.", tone: "error" });
                    }
                    void finish({ code, ...ids });
                }, 600);
            },
            { config_id: config.config_id, response_type: "code", override_default_response_type: true, extras: { version: "v4", setup: {} } },
        );
    };

    const disconnect = async (c: Connection) => {
        if (!confirm(`Disconnect ${c.display_phone_number || c.phone_number_id}? Campaign steps on WhatsApp will stop sending from this number.`)) return;
        try {
            const out = await api<{ warning: string | null }>(`/api/integrations/whatsapp?id=${encodeURIComponent(c.id)}`, { method: "DELETE" });
            toast("WhatsApp disconnected", { description: out.warning || undefined, tone: out.warning ? "error" : "info" });
            await load();
        } catch (e: any) {
            toast("Couldn't disconnect", { description: e.message, tone: "error" });
        }
    };

    if (conns === null) return <Card><p className="text-[13px]" style={{ color: "var(--text-3)" }}>Loading…</p></Card>;

    return (
        <div className="space-y-5">
            {conns.map((c) => (
                <ConnectedNumber key={c.id} c={c} onDisconnect={() => disconnect(c)} />
            ))}

            {conns.length === 0 && (
                <Card title="Connect your WhatsApp Business number" description="Customers see your business name and number. Replies come straight back into ScalePods." icon={Plug} accent={ACCENT}>
                    {!config?.is_configured && (
                        <Callout tone="amber" title="WhatsApp isn't set up on the server yet">
                            The Meta app settings (META_APP_ID, META_CONFIG_ID, META_APP_SECRET, WHATSAPP_VERIFY_TOKEN) are missing.
                        </Callout>
                    )}
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                        <Button variant="primary" icon={SiMeta} loading={busy} disabled={!config?.is_configured} onClick={connectWithMeta}>
                            Connect with Meta
                        </Button>
                        <Button variant="ghost" icon={Wrench} onClick={() => setShowManual((v) => !v)}>
                            {showManual ? "Hide manual setup" : "I already have a Cloud API token"}
                        </Button>
                    </div>
                    <p className="mt-3 text-[12.5px]" style={{ color: "var(--text-3)" }}>
                        Use a number that no other ScalePods tool uses. {config?.platform_line_configured ? "Until you connect, one-to-one messages go out from ScalePods' shared line." : ""}
                    </p>
                </Card>
            )}

            {conns.length === 0 && showManual && (
                <Card title="Manual connection" description="For a WhatsApp Business Account you already run on the Cloud API." icon={Wrench} accent={ACCENT}>
                    <div className="grid gap-4 md:grid-cols-2">
                        <Field label="WhatsApp Business Account ID" required>
                            <Input mono value={manual.waba_id} onChange={(e) => setManual((m) => ({ ...m, waba_id: e.target.value }))} />
                        </Field>
                        <Field label="Phone number ID" required>
                            <Input mono value={manual.phone_number_id} onChange={(e) => setManual((m) => ({ ...m, phone_number_id: e.target.value }))} />
                        </Field>
                        <Field label="Permanent access token" required className="md:col-span-2" hint="A system user token with whatsapp_business_messaging and whatsapp_business_management. Stored encrypted.">
                            <SecretInput value={manual.access_token} placeholder="EAAG…" onChange={(v) => setManual((m) => ({ ...m, access_token: v }))} />
                        </Field>
                    </div>
                    <div className="mt-5 flex justify-end">
                        <Button
                            variant="primary"
                            loading={busy}
                            disabled={!manual.waba_id.trim() || !manual.phone_number_id.trim() || manual.access_token.trim().length < 20}
                            onClick={() => {
                                setBusy(true);
                                void finish({ manual: true, ...manual });
                            }}
                        >
                            Connect number
                        </Button>
                    </div>
                </Card>
            )}
        </div>
    );
}

function ConnectedNumber({ c, onDisconnect }: { c: Connection; onDisconnect: () => void }) {
    const live = c.status === "active";
    return (
        <div className="space-y-4">
            <div className="glass relative overflow-hidden rounded-2xl p-5">
                <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                    <div className="flex items-center gap-4">
                        <ProviderTile icon={FaWhatsapp} color={ACCENT} size={52} />
                        <div className="min-w-0">
                            <p className="text-[18px] font-semibold tracking-[-0.02em] text-fg">{c.verified_name || "WhatsApp Business"}</p>
                            <p className="mt-0.5 text-[13px]" style={{ color: "var(--text-2)" }}>
                                {c.display_phone_number || c.phone_number_id} · {c.provider === "meta_embedded" ? "connected with Meta" : "manual connection"}
                            </p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={live ? "green" : "red"} dot>{live ? "Live" : "Needs attention"}</Badge>
                        {c.payment?.billing_hub_url && (
                            <Button variant="secondary" size="sm" icon={ExternalLink} onClick={() => window.open(String(c.payment.billing_hub_url), "_blank", "noopener")}>
                                Meta billing
                            </Button>
                        )}
                        <Button variant="danger" size="sm" icon={Unplug} onClick={onDisconnect}>
                            Disconnect
                        </Button>
                    </div>
                </div>
            </div>
            {c.last_error && <Callout tone="red" title="This number isn't fully set up">{c.last_error}</Callout>}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Quality rating" value={c.quality_rating || "—"} hint="From Meta" icon={MessageSquareText} />
                <StatCard label="Messaging limit" value={c.messaging_limit_tier || "—"} hint="Business-initiated / 24h" icon={Send} />
                <StatCard label="Replies" value={c.webhook_url ? "Coming here" : "Not set"} hint="This number's webhook" icon={Plug} />
                <StatCard label="Connected" value={fmtDate(c.connected_at)} hint={c.waba_id} icon={FaWhatsapp} />
            </div>
        </div>
    );
}

/* ───────────────────────── Templates ───────────────────────── */

const STATUS_TONE: Record<string, "green" | "amber" | "red" | "slate"> = { APPROVED: "green", PENDING: "amber", REJECTED: "red", PAUSED: "red", DISABLED: "red" };

export function WhatsAppTemplatesPanel() {
    const [rows, setRows] = useState<TemplateRow[] | null>(null);
    const [busy, setBusy] = useState<"" | "refresh" | "provision" | "create">("");
    const [draft, setDraft] = useState({ name: "", category: "MARKETING", bodyText: "", examples: "" });

    const load = useCallback(async (refresh = false) => {
        try {
            const out = await api<{ templates: TemplateRow[] }>(`/api/integrations/whatsapp/templates${refresh ? "?refresh=1" : ""}`);
            setRows(out.templates);
        } catch (e: any) {
            setRows([]);
            if (refresh) toast("Couldn't refresh templates", { description: e.message, tone: "error" });
        }
    }, []);
    useEffect(() => void load(true), [load]);

    const run = async (kind: "refresh" | "provision" | "create") => {
        setBusy(kind);
        try {
            if (kind === "refresh") await load(true);
            if (kind === "provision") {
                const out = await api<{ created: number; templates: TemplateRow[] }>("/api/integrations/whatsapp/templates", { method: "POST", body: JSON.stringify({ action: "provision" }) });
                setRows(out.templates);
                toast(out.created ? `${out.created} templates sent to Meta for review` : "All default templates are already there");
            }
            if (kind === "create") {
                const out = await api<{ templates: TemplateRow[] }>("/api/integrations/whatsapp/templates", {
                    method: "POST",
                    body: JSON.stringify({
                        name: draft.name,
                        category: draft.category,
                        language: "en",
                        bodyText: draft.bodyText,
                        exampleValues: draft.examples.split(",").map((x) => x.trim()).filter(Boolean),
                    }),
                });
                setRows(out.templates);
                setDraft({ name: "", category: "MARKETING", bodyText: "", examples: "" });
                toast("Template sent to Meta for review");
            }
        } catch (e: any) {
            toast("That didn't work", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };

    return (
        <div className="space-y-5">
            <Card
                title="Message templates"
                description="Messages that start a conversation need a Meta-approved template. Sales templates start with sales_."
                icon={MessageSquareText}
                accent={ACCENT}
                actions={
                    <div className="flex gap-2">
                        <Button size="sm" icon={RefreshCw} loading={busy === "refresh"} onClick={() => run("refresh")}>
                            Check status
                        </Button>
                        <Button size="sm" variant="primary" icon={Plus} loading={busy === "provision"} onClick={() => run("provision")}>
                            Add default templates
                        </Button>
                    </div>
                }
            >
                {rows === null ? (
                    <p className="text-[13px]" style={{ color: "var(--text-3)" }}>Loading…</p>
                ) : rows.length === 0 ? (
                    <EmptyState icon={MessageSquareText} title="No templates yet" description="Connect a number first; the default sales templates are added when you connect." />
                ) : (
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        {rows.map((t) => (
                            <div key={t.id} className="glass-inset rounded-xl p-4">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="truncate font-mono text-[12.5px] font-semibold text-fg">{t.name}</span>
                                    <Badge tone={STATUS_TONE[t.status] || "slate"} dot>{t.status.toLowerCase()}</Badge>
                                </div>
                                <p className="mt-1 text-[11px]" style={{ color: "var(--text-3)" }}>
                                    {(t.category || "").toLowerCase()} · {t.language} · checked {fmtDate(t.synced_at, true)}
                                </p>
                                {t.rejected_reason && <p className="mt-2 text-[12px]" style={{ color: "var(--text-2)" }}>Rejected: {t.rejected_reason}</p>}
                            </div>
                        ))}
                    </div>
                )}
            </Card>

            <Card title="New template" description="Use {{1}}, {{2}}… for values filled per lead, and give a sample for each." icon={Plus} accent={ACCENT}>
                <div className="grid gap-4 md:grid-cols-3">
                    <Field label="Name" required hint="Lowercase, numbers and _. sales_ is added for you.">
                        <Input mono value={draft.name} placeholder="intro_offer" onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value.toLowerCase().replace(/\s+/g, "_") }))} />
                    </Field>
                    <Field label="Category">
                        <Select value={draft.category} onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))} options={["MARKETING", "UTILITY"]} />
                    </Field>
                    <Field label="Samples" hint="Comma-separated, one per {{n}}.">
                        <Input value={draft.examples} placeholder="Priya, Northline Labs" onChange={(e) => setDraft((d) => ({ ...d, examples: e.target.value }))} />
                    </Field>
                    <Field label="Body" required className="md:col-span-3">
                        <Textarea rows={3} value={draft.bodyText} placeholder="Hi {{1}}, this is {{2}}… Reply STOP to opt out." onChange={(e) => setDraft((d) => ({ ...d, bodyText: e.target.value }))} />
                    </Field>
                </div>
                <div className="mt-4 flex justify-end">
                    <Button variant="primary" icon={Send} loading={busy === "create"} disabled={!draft.name.trim() || !draft.bodyText.trim()} onClick={() => run("create")}>
                        Submit for review
                    </Button>
                </div>
            </Card>
        </div>
    );
}
