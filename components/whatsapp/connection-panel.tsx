"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { SiMeta } from "react-icons/si";
import { CheckCircle2, Circle, ExternalLink, Loader2, MessageSquareText, Plug, Plus, RefreshCw, Send, Unplug, Wrench, XCircle } from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Field, Input, ProviderTile, Select, StatCard, Textarea, fmtDate, toast } from "@/components/saas/ui";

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
    checked_at: string | null;
};
type Config = { app_id: string; config_id: string; graph_version: string; is_configured: boolean; platform_line_configured: boolean };
type TemplateRow = { id: string; name: string; language: string; category: string | null; status: string; rejected_reason: string | null; is_custom: boolean; body_text?: string | null; synced_at: string };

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

const QUALITY_HELP: Record<string, string> = {
    GREEN: "High quality: people aren't blocking or reporting your messages.",
    YELLOW: "Medium quality: some people are blocking or reporting. Send fewer, more useful messages.",
    RED: "Low quality: many blocks or reports. Meta may lower your limit. Pause marketing and review your templates.",
    UNKNOWN: "Meta hasn't rated this number yet. New numbers get a rating after they've sent enough messages.",
};
const qualityLabel = (q: string | null) => {
    const v = String(q || "UNKNOWN").toUpperCase();
    return v === "GREEN" ? "High" : v === "YELLOW" ? "Medium" : v === "RED" ? "Low" : "Not rated yet";
};
const limitLabel = (tier: string | null) => {
    const t = String(tier || "").toUpperCase();
    if (!t) return "Not reported yet";
    if (t.includes("UNLIMITED")) return "Unlimited";
    const m = t.match(/(\d+)\s*(K)?/);
    return m ? `${(Number(m[1]) * (m[2] ? 1000 : 1)).toLocaleString("en-US")} a day` : t;
};

type ConnectJob = {
    id: string;
    status: "running" | "done" | "failed";
    error: string | null;
    warnings: string[];
    steps: { key: string; label: string; state: "done" | "running" | "failed" | "waiting" }[];
};

/** Live progress of the server-side setup after Meta's popup. Safe to refresh or leave: it keeps going. */
function ConnectProgress({ job, onClose }: { job: ConnectJob; onClose?: () => void }) {
    return (
        <Card
            title={job.status === "failed" ? "Connecting didn't finish" : "Finishing your WhatsApp setup"}
            description={job.status === "failed" ? job.error || "Something went wrong." : "This takes up to 2 minutes. You can refresh or leave this page; it keeps going and shows here when you're back."}
            icon={Plug}
            accent={ACCENT}
        >
            <ol className="space-y-2">
                {job.steps.map((s) => (
                    <li key={s.key} className="flex items-center gap-2.5 text-[13px]">
                        {s.state === "done" ? (
                            <CheckCircle2 size={16} className="text-success" />
                        ) : s.state === "running" ? (
                            <Loader2 size={16} className="animate-spin" style={{ color: ACCENT }} />
                        ) : s.state === "failed" ? (
                            <XCircle size={16} className="text-danger" />
                        ) : (
                            <Circle size={16} className="text-fg-3" />
                        )}
                        <span className={s.state === "waiting" ? "text-fg-3" : "text-fg"}>{s.label}</span>
                    </li>
                ))}
            </ol>
            {onClose && (
                <div className="mt-3 flex justify-end">
                    <Button size="sm" variant="secondary" onClick={onClose}>
                        Try again
                    </Button>
                </div>
            )}
        </Card>
    );
}

export function WhatsAppConnectionPanel() {
    const [config, setConfig] = useState<Config | null>(null);
    const [conns, setConns] = useState<Connection[] | null>(null);
    const [busy, setBusy] = useState(false);
    const session = useRef<{ waba_id?: string; phone_number_id?: string; business_id?: string }>({});
    const [job, setJob] = useState<ConnectJob | null>(null);

    const load = useCallback(async () => {
        const [c, list] = await Promise.all([
            api<Config>("/api/integrations/whatsapp/config").catch(() => null),
            api<{ connections: Connection[] }>("/api/integrations/whatsapp").catch(() => ({ connections: [] })),
        ]);
        setConfig(c);
        setConns(list.connections);
    }, []);
    useEffect(() => void load(), [load]);

    // A setup started earlier keeps running on the server: pick its progress back up after a refresh.
    useEffect(() => {
        api<{ job: ConnectJob | null }>("/api/integrations/whatsapp/embedded-signup")
            .then((d) => {
                if (d.job?.status === "running") setJob(d.job);
            })
            .catch(() => undefined);
    }, []);
    useEffect(() => {
        if (job?.status !== "running") return;
        const t = setInterval(async () => {
            const d = await api<{ job: ConnectJob | null }>("/api/integrations/whatsapp/embedded-signup").catch(() => null);
            if (!d?.job) return;
            setJob(d.job);
            if (d.job.status === "done") {
                toast("WhatsApp connected", { description: d.job.warnings?.length ? d.job.warnings.join(" ") : undefined });
                await load();
            } else if (d.job.status === "failed") {
                toast("Couldn't finish connecting WhatsApp", { description: d.job.error || "", tone: "error" });
                await load();
            }
        }, 2000);
        return () => clearInterval(t);
    }, [job?.status, load]);

    // Load Meta's SDK ahead of the click: FB.login must run inside the click itself or browsers block the popup.
    const [sdkReady, setSdkReady] = useState(false);
    useEffect(() => {
        if (!config?.is_configured) return;
        loadFacebookSdk(config.app_id, config.graph_version)
            .then(() => setSdkReady(true))
            .catch((e: Error) => toast(e.message, { tone: "error" }));
    }, [config?.is_configured, config?.app_id, config?.graph_version]);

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
            if (data.data?.waba_id || data.data?.phone_number_id || data.data?.business_id) {
                // FINISH, FINISH_ONLY_WABA, FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING (or a partial update): keep what we got
                session.current = {
                    waba_id: data.data?.waba_id || session.current.waba_id,
                    phone_number_id: data.data?.phone_number_id || session.current.phone_number_id,
                    business_id: data.data?.business_id || session.current.business_id,
                };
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
            const out = await api<{ ok: boolean; connection: Connection; warnings: string[]; job?: ConnectJob }>("/api/integrations/whatsapp/embedded-signup", { method: "POST", body: JSON.stringify(body) });
            if (out.job) {
                setJob(out.job);
                return;
            }
            if (out.ok) toast("WhatsApp connected", { description: out.connection.display_phone_number || out.connection.phone_number_id });
            else toast("Connected, but something needs attention", { description: out.connection.last_error || "", tone: "error" });
            await load();
        } catch (e: any) {
            toast("Couldn't connect WhatsApp", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const connectWithMeta = () => {
        if (!config?.is_configured) return;
        if (!sdkReady || !window.FB) return toast("Meta's sign-up is still loading. Try again in a moment.", { tone: "info" });
        setBusy(true);
        session.current = {};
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

    const numberAction = async (c: Connection, action: "check" | "repair") => {
        if (action === "repair" && !confirm("Point this number's messages back at the sales app? If another ScalePods tool uses this number, it will stop getting its replies.")) return;
        try {
            const out = await api<{ ok: boolean; issue: string | null }>("/api/integrations/whatsapp", { method: "POST", body: JSON.stringify({ id: c.id, action }) });
            toast(out.ok ? "Number checked: all good" : "Checked: something needs attention", { tone: out.ok ? "info" : "error" });
            await load();
        } catch (e: any) {
            toast(action === "repair" ? "Couldn't repair" : "Couldn't check", { description: e.message, tone: "error" });
        }
    };

    if (job && (job.status === "running" || job.status === "failed")) {
        return (
            <div className="space-y-5">
                <ConnectProgress job={job} onClose={job.status === "failed" ? () => setJob(null) : undefined} />
                {conns?.map((c) => <ConnectedNumber key={c.id} c={c} onDisconnect={() => disconnect(c)} onAction={(a) => numberAction(c, a)} />)}
            </div>
        );
    }

    if (conns === null) return <Card><p className="text-[13px]" style={{ color: "var(--text-3)" }}>Loading…</p></Card>;

    return (
        <div className="space-y-5">
            {conns.map((c) => (
                <ConnectedNumber key={c.id} c={c} onDisconnect={() => disconnect(c)} onAction={(a) => numberAction(c, a)} />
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
                    </div>
                    <p className="mt-3 text-[12.5px]" style={{ color: "var(--text-3)" }}>
                        Use a number that no other ScalePods tool uses. {config?.platform_line_configured ? "Until you connect, one-to-one messages go out from ScalePods' shared line." : ""}
                    </p>
                </Card>
            )}

        </div>
    );
}

function ConnectedNumber({ c, onDisconnect, onAction }: { c: Connection; onDisconnect: () => void; onAction: (a: "check" | "repair") => Promise<void> }) {
    const [busy, setBusy] = useState<string | null>(null);
    const run = async (a: "check" | "repair") => {
        setBusy(a);
        await onAction(a).finally(() => setBusy(null));
    };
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
                        <Button variant="secondary" size="sm" icon={RefreshCw} loading={busy === "check"} disabled={!!busy} onClick={() => run("check")}>
                            Check now
                        </Button>
                        {!live && (
                            <Button variant="primary" size="sm" icon={Wrench} loading={busy === "repair"} disabled={!!busy} onClick={() => run("repair")}>
                                Repair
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
                <StatCard
                    label="Quality rating"
                    value={<span title={QUALITY_HELP[String(c.quality_rating || "UNKNOWN").toUpperCase()] ?? ""}>{qualityLabel(c.quality_rating)}</span>}
                    hint="From Meta, based on blocks and reports"
                    icon={MessageSquareText}
                />
                <StatCard
                    label="Messaging limit"
                    value={<span title="How many people your number can start a conversation with in 24 hours. Meta raises it as you send good-quality messages.">{limitLabel(c.messaging_limit_tier)}</span>}
                    hint="New conversations you start / 24h"
                    icon={Send}
                />
                <StatCard label="Replies" value={c.webhook_url ? "Coming here" : "Not set"} hint="This number's webhook" icon={Plug} />
                <StatCard label="Last checked" value={c.checked_at ? fmtDate(c.checked_at, true) : "—"} hint="Checked with Meta every hour" icon={FaWhatsapp} />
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
                                {t.rejected_reason && t.rejected_reason !== "NONE" && t.status === "REJECTED" && <p className="mt-2 text-[12px]" style={{ color: "var(--text-2)" }}>Rejected: {t.rejected_reason}</p>}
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
