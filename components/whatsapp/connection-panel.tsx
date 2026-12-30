"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { SiMeta } from "react-icons/si";
import { CheckCircle2, Circle, ExternalLink, Eye, Loader2, MessageSquareText, Pencil, Phone, Plug, Plus, RefreshCw, Reply, Send, Unplug, Wrench, XCircle, Copy } from "lucide-react";
import { TemplateBuilder, type EditingTemplate } from "@/components/whatsapp/template-builder";
import { WaPreview } from "@/components/whatsapp/wa-preview";
import { buildPreviewFromTemplate, parseTemplateComponents } from "@/lib/whatsapp/template-components";
import { editBlockers, joinReasons } from "@/lib/whatsapp/meta-template";
import { Badge, Button, Callout, Card, EmptyState, Field, Input, Modal, ProviderTile, Select, StatRow, Textarea, fmtDate, toast } from "@/components/saas/ui";
import { confirmDialog } from "@/components/platform/dialogs";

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
    is_default?: boolean;
};
type Config = { app_id: string; config_id: string; graph_version: string; is_configured: boolean; platform_line_configured: boolean; mm_api_signup?: boolean };
type TemplateRow = {
    tracked_links?: Record<string, string> | null;
    id: string;
    meta_id?: string | null;
    parameter_format?: string | null;
    variable_bindings?: Record<string, string> | null;
    name: string;
    language: string;
    category: string | null;
    status: string;
    rejected_reason: string | null;
    is_custom: boolean;
    body_text?: string | null;
    components?: Array<Record<string, any>> | null;
    connection_id?: string | null;
    synced_at: string;
};
/** Meta lets a template be edited only when it's approved, rejected or paused. */
const EDITABLE_STATUS = ["APPROVED", "REJECTED", "PAUSED"];
const footerOf = (t: TemplateRow) => String(t.components?.find((c) => String(c?.type).toUpperCase() === "FOOTER")?.text ?? "");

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
    RED: "Low quality: many blocks or reports. Campaigns on this number wait until the rating recovers (see Sending rules below).",
    UNKNOWN: "Meta hasn't rated this number yet. New numbers get a rating after they've sent enough messages.",
};
const qualityLabel = (q: string | null) => {
    const v = String(q || "UNKNOWN").toUpperCase();
    return v === "GREEN" ? "High quality" : v === "YELLOW" ? "Medium quality" : v === "RED" ? "Low quality" : "Not rated yet";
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
            panel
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
                        return toast("Meta didn't share which number you picked", { description: "Press Connect with Meta again and finish every screen in the pop-up.", tone: "error" });
                    }
                    void finish({ code, ...ids });
                }, 600);
            },
            { config_id: config.config_id, response_type: "code", override_default_response_type: true, extras: { version: "v4", setup: {}, ...(config.mm_api_signup ? { features: [{ name: "marketing_messages_lite" }] } : {}) } },
        );
    };

    const disconnect = async (c: Connection) => {
        if (!(await confirmDialog({ title: `Disconnect ${c.display_phone_number || c.phone_number_id}?`, description: "WhatsApp campaigns stop sending from this number.", confirmLabel: "Disconnect", danger: true }))) return;
        try {
            const out = await api<{ warning: string | null }>(`/api/integrations/whatsapp?id=${encodeURIComponent(c.id)}`, { method: "DELETE" });
            toast("WhatsApp disconnected", { description: out.warning || undefined, tone: out.warning ? "error" : "info" });
            await load();
        } catch (e: any) {
            toast("Couldn't disconnect", { description: e.message, tone: "error" });
        }
    };

    const numberAction = async (c: Connection, action: NumberAction) => {
        if (action === "payment_added") {
            try {
                await api("/api/integrations/whatsapp", { method: "POST", body: JSON.stringify({ id: c.id, action }) });
                toast("Payment method marked as added", { description: "The app keeps checking with Meta in the background." });
                await load();
            } catch (e: any) {
                toast("Couldn't save that", { description: e.message, tone: "error" });
            }
            return;
        }
        if (action === "default") {
            try {
                await api("/api/integrations/whatsapp", { method: "POST", body: JSON.stringify({ id: c.id, action }) });
                toast(`${c.display_phone_number || "This number"} is now the default`, { description: "Replies keep going out from the number each contact wrote to." });
                await load();
            } catch (e: any) {
                toast("Couldn't change the default", { description: e.message, tone: "error" });
            }
            return;
        }
        if (action === "recheck") {
            // quiet check from the Meta step dialog: no toast, just fresh status
            await api("/api/integrations/whatsapp", { method: "POST", body: JSON.stringify({ id: c.id, action: "check" }) }).catch(() => undefined);
            await load();
            return;
        }
        if (action === "repair" && !(await confirmDialog({ title: "Send this number's messages to the sales app?", description: "If another ScalePods tool uses this number, it stops getting the replies.", confirmLabel: "Send them here" }))) return;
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
                {conns?.map((c) => <ConnectedNumber key={c.id} c={c} onDisconnect={() => disconnect(c)} onAction={(a) => numberAction(c, a)} several={conns.length > 1} />)}
            </div>
        );
    }

    if (conns === null) return <p className="sp-panel px-4 py-4 text-[13px] sm:px-5" style={{ color: "var(--text-3)" }}>Loading…</p>;

    return (
        <div className="space-y-5" data-guide="wa-connection">
            {conns.map((c) => (
                <ConnectedNumber key={c.id} c={c} several={conns.length > 1} onDisconnect={() => disconnect(c)} onAction={(a) => numberAction(c, a)} />
            ))}

            {conns.length > 0 && (
                <div className="sp-panel flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                    <div>
                        <p className="text-[13.5px] font-semibold text-fg">Add another number</p>
                        <p className="text-[12.5px] text-fg-3">
                            For another team, country or brand. Campaigns can pick their number, and replies go out from the number each contact wrote to.
                        </p>
                    </div>
                    <Button variant="secondary" icon={SiMeta} loading={busy} disabled={!config?.is_configured} onClick={connectWithMeta} data-guide="wa-connect-meta">
                        Connect another
                    </Button>
                </div>
            )}

            {conns.length === 0 && (
                <Card panel title="Connect your WhatsApp Business number" description="Customers see your business name and number. Their replies show up here.">
                    {!config?.is_configured && (
                        <Callout tone="amber" title="WhatsApp isn't set up on the server yet">
                            <span>Ask your ScalePods admin to finish the Meta setup.</span>
                        </Callout>
                    )}
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                        <Button variant="primary" icon={SiMeta} loading={busy} disabled={!config?.is_configured} onClick={connectWithMeta} data-guide="wa-connect-meta">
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

type NumberAction = "check" | "recheck" | "repair" | "default" | "payment_added";
function ConnectedNumber({ c, several, onDisconnect, onAction }: { c: Connection; several?: boolean; onDisconnect: () => void; onAction: (a: NumberAction) => Promise<void> }) {
    const [busy, setBusy] = useState<string | null>(null);
    const run = async (a: NumberAction) => {
        setBusy(a);
        await onAction(a).finally(() => setBusy(null));
    };
    const live = c.status === "active";
    return (
        <div className="sp-block space-y-4">
            <div>
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                    <div className="flex items-center gap-4">
                        <ProviderTile icon={FaWhatsapp} color={ACCENT} size={40} />
                        <div className="min-w-0">
                            <p className="text-[15.5px] font-semibold text-fg">{c.verified_name || "WhatsApp Business"}</p>
                            <p className="mt-0.5 text-[13px]" style={{ color: "var(--text-2)" }}>
                                {c.display_phone_number || c.phone_number_id} · {c.provider === "meta_embedded" ? "connected with Meta" : "manual connection"}
                            </p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={live ? "green" : "red"} dot>{live ? "Live" : "Needs attention"}</Badge>
                        {several && c.is_default && <Badge tone="blue">Default</Badge>}
                        {several && !c.is_default && live && (
                            <Button variant="ghost" size="sm" loading={busy === "default"} disabled={!!busy} onClick={() => run("default")}>
                                Make default
                            </Button>
                        )}
                        <Button variant="secondary" size="sm" icon={RefreshCw} loading={busy === "check"} disabled={!!busy} onClick={() => run("check")}>
                            Check now
                        </Button>
                        {!live && (
                            <Button variant="primary" size="sm" icon={Wrench} data-guide="wa-repair" loading={busy === "repair"} disabled={!!busy} onClick={() => run("repair")}>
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
            <AccountStatus c={c} onCheck={() => run("check")} onRecheck={() => onAction("recheck")} onConfirm={() => run("payment_added")} checking={busy === "check"} />
            <StatRow
                bare
                className="border-t border-tint/[0.08] pt-3"
                items={[
                    { label: "Quality rating", value: qualityLabel(c.quality_rating), hint: "Meta's score, from blocks and reports", title: QUALITY_HELP[String(c.quality_rating || "UNKNOWN").toUpperCase()] },
                    { label: "Daily limit", value: limitLabel(c.messaging_limit_tier), hint: "People you can message first in 24 hours, across all your numbers", title: "Meta sets this for your whole business, not for one number, and raises it as you send messages people want." },
                    { label: "Replies", value: c.webhook_url ? "Arriving here" : "Not set up", hint: "Where customers' messages go" },
                    { label: "Last checked", value: c.checked_at ? fmtDate(c.checked_at, true) : "—", hint: "Checked with Meta every hour" },
                ]}
            />
        </div>
    );
}

/**
 * What Meta says about the business account: its review, the business verification and whether a
 * payment method is on it. Meta has no API that adds a payment method; the business adds it in
 * WhatsApp Manager ("Add payment method"), then "Check again" reads it back.
 */
const REVIEW_LABEL: Record<string, { text: string; tone: "green" | "amber" | "red" | "slate"; help: string }> = {
    APPROVED: { text: "Approved", tone: "green", help: "Meta approved this WhatsApp Business account." },
    PENDING: { text: "In review", tone: "amber", help: "Meta is still reviewing this account. Templates can wait until it's done." },
    REJECTED: { text: "Rejected", tone: "red", help: "Meta rejected this account. Open WhatsApp Manager for the reason and to appeal." },
};
const VERIFY_LABEL: Record<string, { text: string; tone: "green" | "amber" | "red" | "slate" }> = {
    verified: { text: "Verified", tone: "green" },
    pending: { text: "Pending", tone: "amber" },
    pending_submission: { text: "Not submitted", tone: "slate" },
    not_verified: { text: "Not verified", tone: "slate" },
    rejected: { text: "Rejected", tone: "red" },
    failed: { text: "Failed", tone: "red" },
};

/** Meta's own pages for the two steps that can only be done there. Both come from the account's ids. */
const metaUrl = (kind: "payment" | "verification", c: Connection) => {
    const biz = String(c.business_id || (c.payment as any)?.business_id || "").replace(/\D/g, "");
    const waba = (c.waba_id || "").replace(/\D/g, "");
    const u =
        kind === "payment"
            ? new URL("https://business.facebook.com/latest/billing_hub/accounts")
            : new URL("https://business.facebook.com/settings/security/");
    if (biz) u.searchParams.set("business_id", biz);
    if (kind === "payment" && waba) u.searchParams.set("asset_id", waba);
    return u.toString();
};

/**
 * Opens Meta's page in a pop-up. Meta's pages cut the link back to this window, so the app can't tell
 * when the pop-up closes; the dialog checks with Meta every 20 seconds instead. Returns false when the
 * browser blocked the pop-up.
 */
function openMetaPopup(url: string): boolean {
    const w = Math.min(1100, window.screen.availWidth - 40);
    const h = Math.min(820, window.screen.availHeight - 60);
    const left = Math.max(0, (window.screenX ?? 0) + (window.outerWidth - w) / 2);
    const top = Math.max(0, (window.screenY ?? 0) + (window.outerHeight - h) / 2);
    const popup = window.open(url, "_blank", `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
    return Boolean(popup);
}

const STEPS: Record<"payment" | "verification", { title: string; intro: string; steps: string[]; note?: string }> = {
    payment: {
        title: "Add a payment method on Meta",
        intro: "Meta bills the business directly for WhatsApp conversations, so the card goes on Meta's page, not here.",
        steps: [
            "Sign in with the Facebook account that manages this business.",
            "In Billing & payments, pick this WhatsApp Business account.",
            "Choose Add payment method, add the card and save.",
            "Come back here. This window checks with Meta every 20 seconds.",
        ],
        note: "Payment configurations in WhatsApp Manager is something else: it's for taking payments from customers in India, so you don't need it here.",
    },
    verification: {
        title: "Verify your business on Meta",
        intro: "Business verification happens in Meta's Security Center. It raises your messaging limits and unlocks the display name check.",
        steps: [
            "Sign in with an admin of this business.",
            "In Security Center, choose Start verification.",
            "Enter the legal business name, address and phone, then upload the document Meta asks for.",
            "Meta usually decides within a few working days. This page shows the result once Meta has it.",
        ],
    },
};

function MetaStepDialog({ kind, c, done, onRecheck, onConfirm, onClose }: { kind: "payment" | "verification"; c: Connection; done: boolean; onRecheck: () => Promise<void>; onConfirm?: () => void; onClose: () => void }) {
    const url = metaUrl(kind, c);
    const info = STEPS[kind];
    const [blocked, setBlocked] = useState(false);
    const [checkedAt, setCheckedAt] = useState<Date | null>(null);
    const [checking, setChecking] = useState(false);
    const started = useRef(Date.now());
    const recheck = useCallback(async () => {
        setChecking(true);
        await onRecheck().finally(() => {
            setChecking(false);
            setCheckedAt(new Date());
        });
    }, [onRecheck]);

    useEffect(() => {
        if (done) return;
        const t = window.setInterval(() => {
            if (Date.now() - started.current > 10 * 60_000) return window.clearInterval(t); // ten minutes, then "Check now"
            if (!document.hidden) void recheck();
        }, 20_000);
        return () => window.clearInterval(t);
    }, [done, recheck]);

    return (
        <Modal
            open
            onClose={onClose}
            title={done ? (kind === "payment" ? "Payment method found" : "Business verified") : info.title}
            description={done ? "Meta confirmed it. You can close this window." : info.intro}
            footer={
                <div className="flex flex-wrap justify-end gap-2">
                    {!done && onConfirm && (
                        <Button size="sm" variant="ghost" icon={CheckCircle2} onClick={onConfirm} title="Meta's billing log can take a while to show a new card.">
                            I've added it
                        </Button>
                    )}
                    {!done && (
                        <Button size="sm" variant="ghost" icon={RefreshCw} loading={checking} onClick={() => void recheck()}>
                            Check now
                        </Button>
                    )}
                    <Button size="sm" variant={done ? "primary" : "secondary"} onClick={onClose}>
                        {done ? "Done" : "Close"}
                    </Button>
                </div>
            }
        >
            {done ? (
                <p className="flex items-center gap-2 text-[13px] text-fg">
                    <CheckCircle2 size={16} style={{ color: ACCENT }} /> All set on Meta.
                </p>
            ) : (
                <div className="space-y-4">
                    <ol className="list-decimal space-y-1.5 pl-5 text-[13px] text-fg-2">
                        {info.steps.map((step) => (
                            <li key={step}>{step}</li>
                        ))}
                    </ol>
                    <p className="text-[12px] text-fg-3">
                        Meta&apos;s page uses the Facebook account signed in to this browser, not your ScalePods login. If it says the content isn&apos;t available, sign in to Facebook as an admin of this business and open it again.
                    </p>
                    {info.note && <p className="text-[12px] text-fg-3">{info.note}</p>}
                    {blocked && (
                        <Callout tone="amber" title="Your browser blocked the pop-up">
                            Allow pop-ups for this site, or open Meta's page in a new tab with the button below.
                        </Callout>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" variant="primary" icon={ExternalLink} onClick={() => setBlocked(!openMetaPopup(url))}>
                            Open Meta's page
                        </Button>
                        <a href={url} target="_blank" rel="noopener noreferrer" className="text-[12.5px] underline text-fg-2">
                            Open in a new tab instead
                        </a>
                    </div>
                    <p className="flex items-center gap-2 text-[12px] text-fg-3">
                        {checking ? <Loader2 size={13} className="animate-spin" /> : <Circle size={10} />}
                        {checking ? "Checking with Meta…" : checkedAt ? `Last checked ${checkedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. Not added yet.` : "Waiting for you to finish on Meta's page."}
                    </p>
                </div>
            )}
        </Modal>
    );
}

function AccountStatus({ c, onCheck, onRecheck, onConfirm, checking }: { c: Connection; onCheck: () => void; onRecheck: () => Promise<void>; onConfirm: () => void; checking: boolean }) {
    const p = (c.payment || {}) as Record<string, any>;
    const review = REVIEW_LABEL[String(p.account_review_status || "").toUpperCase()];
    const verifyKey = String(p.business_verification_status || "").toLowerCase();
    const verify = VERIFY_LABEL[verifyKey];
    const verified = verifyKey === "verified";
    const hasPayment = p.has_payment_method === true;
    const [dialog, setDialog] = useState<"payment" | "verification" | null>(null);
    // the click opens Meta's page straight away (a pop-up needs the click), and the dialog guides the rest
    const start = (kind: "payment" | "verification") => {
        openMetaPopup(metaUrl(kind, c));
        setDialog(kind);
    };
    return (
        <div className="border-t border-tint/[0.08] pt-4">
            <div className="grid gap-3 sm:grid-cols-3">
                <div title={review?.help}>
                    <p className="text-[11.5px] text-fg-3">Account review</p>
                    <div className="mt-1">{review ? <Badge tone={review.tone} dot>{review.text}</Badge> : <span className="text-[13px] text-fg-3">Not read yet</span>}</div>
                    {review?.text === "In review" && <p className="mt-1 text-[11.5px] text-fg-3">Meta reviews this on its own. Nothing to do.</p>}
                </div>
                <div>
                    <p className="text-[11.5px] text-fg-3">Business verification</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                        {verify ? <Badge tone={verify.tone} dot>{verify.text}</Badge> : <span className="text-[13px] text-fg-3">Not read yet</span>}
                        {!verified && (
                            <button type="button" className="text-[12px] font-medium underline" style={{ color: ACCENT }} onClick={() => start("verification")} data-guide="wa-verify">
                                {verifyKey === "pending" ? "View on Meta" : "Verify now"}
                            </button>
                        )}
                    </div>
                </div>
                <div>
                    <p className="text-[11.5px] text-fg-3">Payment method</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                        {hasPayment ? (
                            <Badge tone="green" dot>
                                {p.verification_method === "manual_confirm" ? "Added (you confirmed)" : "Added"}
                            </Badge>
                        ) : (
                            <Badge tone="amber" dot>Not found</Badge>
                        )}
                    </div>
                </div>
            </div>
            {!hasPayment && (
                <p className="mt-3 text-[12.5px] text-fg-2">
                    Skipped it during setup? You can add it any time. Meta won't deliver paid template messages until a card is on the account.
                </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant={hasPayment ? "ghost" : "primary"} icon={ExternalLink} onClick={() => (hasPayment ? openMetaPopup(metaUrl("payment", c)) : start("payment"))} data-guide="wa-add-payment">
                    {hasPayment ? "Billing on Meta" : "Add payment method"}
                </Button>
                <Button size="sm" variant="ghost" icon={RefreshCw} loading={checking} onClick={onCheck} data-guide="wa-check-again">
                    Check again
                </Button>
            </div>
            {dialog && (
                <MetaStepDialog
                    kind={dialog}
                    c={c}
                    done={dialog === "payment" ? hasPayment : verified}
                    onRecheck={onRecheck}
                    onConfirm={
                        dialog === "payment"
                            ? () => {
                                  onConfirm();
                                  setDialog(null);
                              }
                            : undefined
                    }
                    onClose={() => setDialog(null)}
                />
            )}
        </div>
    );
}

/* ───────────────────────── Templates ───────────────────────── */

const STATUS_TONE: Record<string, "green" | "amber" | "red" | "slate"> = { APPROVED: "green", PENDING: "amber", IN_APPEAL: "amber", REJECTED: "red", PAUSED: "red", DISABLED: "red" };
const STATUS_TEXT: Record<string, { label: string; help: string }> = {
    APPROVED: { label: "Approved", help: "Ready to use in campaigns." },
    PENDING: { label: "In review", help: "Meta decides within 24 hours. This page checks with Meta every 5 minutes." },
    IN_APPEAL: { label: "In appeal", help: "Meta is reviewing your appeal, usually within 24 hours." },
    REJECTED: { label: "Rejected", help: "Fix the reason below and submit it again under a new name, or appeal in WhatsApp Manager." },
    PAUSED: { label: "Paused", help: "Meta paused it after negative feedback from people who got it. It resumes on its own, or you can edit it." },
    DISABLED: { label: "Disabled", help: "Meta disabled it after repeated negative feedback." },
    MISSING: { label: "Not created", help: "This default template isn't on your number yet. Use Add default templates." },
};
// Meta's rejected_reason codes, in plain words
const REJECT_TEXT: Record<string, string> = {
    INVALID_FORMAT: "The format didn't meet Meta's rules, for example a variable at the start or end, or missing samples.",
    TAG_CONTENT_MISMATCH: "The wording doesn't match the chosen category. Marketing wording usually needs the Marketing category.",
    INCORRECT_CATEGORY: "Meta thinks the category is wrong for this wording.",
    PROMOTIONAL: "Meta found promotional wording in a category that doesn't allow it.",
    ABUSIVE_CONTENT: "Meta found content against its policies.",
    SCAM: "Meta flagged it as possibly misleading.",
};

export function WhatsAppTemplatesPanel() {
    const [all, setAll] = useState<TemplateRow[] | null>(null);
    const [numbers, setNumbers] = useState<Connection[]>([]);
    const [numberId, setNumberId] = useState<string>("");
    const [busy, setBusy] = useState<"" | "refresh" | "provision">("");
    const [previewing, setPreviewing] = useState<TemplateRow | null>(null);
    const [editingTpl, setEditingTpl] = useState<EditingTemplate | null>(null);
    const builderRef = useRef<HTMLDivElement>(null);

    // templates belong to a number's WhatsApp Business account; with several numbers, pick which one
    useEffect(() => {
        api<{ connections: Connection[] }>("/api/integrations/whatsapp")
            .then((out) => {
                const live = out.connections.filter((c) => c.status === "active");
                setNumbers(live);
                setNumberId((cur) => cur || live.find((c) => c.is_default)?.id || live[0]?.id || "");
            })
            .catch(() => undefined);
    }, []);
    const rows = all === null ? null : numbers.length > 1 && numberId ? all.filter((t) => !t.connection_id || t.connection_id === numberId) : all;

    const load = useCallback(
        async (refresh = false) => {
            try {
                const q = refresh ? `?refresh=1${numberId ? `&connection_id=${encodeURIComponent(numberId)}` : ""}` : "";
                const out = await api<{ templates: TemplateRow[] }>(`/api/integrations/whatsapp/templates${q}`);
                setAll(out.templates);
            } catch (e: any) {
                setAll((x) => x ?? []);
                if (refresh) toast("Couldn't refresh templates", { description: e.message, tone: "error" });
            }
        },
        [numberId],
    );
    useEffect(() => void load(true), [load]);

    const run = async (kind: "refresh" | "provision") => {
        setBusy(kind);
        try {
            if (kind === "refresh") await load(true);
            if (kind === "provision") {
                const out = await api<{ created: number; templates: TemplateRow[] }>("/api/integrations/whatsapp/templates", {
                    method: "POST",
                    body: JSON.stringify({ action: "provision", connection_id: numberId || undefined }),
                });
                setAll(out.templates);
                toast(out.created ? `${out.created} templates sent to Meta for review` : "All default templates are already there");
            }
        } catch (e: any) {
            toast("That didn't work", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };

    return (
        <div className="space-y-5">
            <div data-guide="wa-template-list">
            <Card
                panel
                title="Message templates"
                description="Messages that start a conversation need a Meta-approved template. Sales templates start with sales_."
                icon={MessageSquareText}
                accent={ACCENT}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        {numbers.length > 1 && (
                            <Select
                                className="!w-[200px]"
                                value={numberId}
                                onChange={(e) => setNumberId(e.target.value)}
                                options={numbers.map((n) => ({ value: n.id, label: `${n.display_phone_number || n.phone_number_id}${n.is_default ? " (default)" : ""}` }))}
                            />
                        )}
                        <Button size="sm" icon={RefreshCw} loading={busy === "refresh"} onClick={() => run("refresh")} data-guide="wa-template-check">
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
                    <EmptyState flat icon={MessageSquareText} title="No templates yet" description="Connect a number first; the default sales templates are added when you connect." />
                ) : (
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        {rows.map((t) => {
                            const parsed = parseTemplateComponents(t.components, { body_text: t.body_text });
                            const locked = editBlockers({ components: t.components, category: t.category, parameterFormat: t.parameter_format });
                            return (
                                <div key={t.id} className="glass-inset flex min-w-0 flex-col rounded-xl p-4">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="truncate font-mono text-[12.5px] font-semibold text-fg">{t.name}</span>
                                        <span title={STATUS_TEXT[t.status]?.help}>
                                            <Badge tone={STATUS_TONE[t.status] || "slate"} dot>
                                                {STATUS_TEXT[t.status]?.label ?? t.status.toLowerCase()}
                                            </Badge>
                                        </span>
                                    </div>
                                    <p className="mt-1 text-[11px]" style={{ color: "var(--text-3)" }}>
                                        {(t.category || "").toLowerCase()} · {t.language}
                                        {parsed.headerFormat !== "NONE" ? ` · ${parsed.headerFormat.toLowerCase()} header` : ""}
                                        {` · checked ${fmtDate(t.synced_at, true)}`}
                                    </p>
                                    {t.body_text && <p className="mt-2 line-clamp-3 whitespace-pre-line text-[12px] text-fg-2">{t.body_text}</p>}
                                    {parsed.footer && (
                                        <p className="mt-1.5 truncate text-[11px]" style={{ color: "var(--text-3)" }}>
                                            Footer: {parsed.footer}
                                        </p>
                                    )}
                                    {parsed.previewButtons.length > 0 && (
                                        <div className="mt-2 space-y-1 border-t pt-2" style={{ borderColor: "var(--line)" }}>
                                            {parsed.previewButtons.map((b, idx) => (
                                                <div key={idx} className="flex min-w-0 items-center gap-1.5 text-[11px] text-fg-2">
                                                    {b.type === "URL" ? (
                                                        <ExternalLink size={11} className="shrink-0 text-fg-3" />
                                                    ) : b.type === "PHONE_NUMBER" || b.type === "VOICE_CALL" ? (
                                                        <Phone size={11} className="shrink-0 text-fg-3" />
                                                    ) : b.type === "COPY_CODE" ? (
                                                        <Copy size={11} className="shrink-0 text-fg-3" />
                                                    ) : (
                                                        <Reply size={11} className="shrink-0 text-fg-3" />
                                                    )}
                                                    <span className="truncate font-medium">{b.text}</span>
                                                    {b.type === "URL" && (
                                                        <span className="truncate font-mono text-[10px] text-fg-3">{b.url}</span>
                                                    )}
                                                    {b.type === "PHONE_NUMBER" && (
                                                        <span className="truncate font-mono text-[10px] text-fg-3">{b.phone_number}</span>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    {t.status === "REJECTED" && (
                                        <p className="mt-2 text-[12px] text-danger">
                                            {REJECT_TEXT[String(t.rejected_reason || "").toUpperCase()] ?? (t.rejected_reason && t.rejected_reason !== "NONE" ? `Meta's reason: ${t.rejected_reason}` : "Meta didn't give a reason.")}
                                        </p>
                                    )}
                                    {EDITABLE_STATUS.includes(t.status) && locked.length > 0 && (
                                        <p className="mt-2 text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                            Edit this one in WhatsApp Manager: {joinReasons(locked)}.
                                        </p>
                                    )}
                                    <div className="mt-auto flex flex-wrap gap-2 pt-3">
                                        <Button size="sm" variant="ghost" icon={Eye} onClick={() => setPreviewing(t)}>
                                            Preview
                                        </Button>
                                        {EDITABLE_STATUS.includes(t.status) && locked.length === 0 && (
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                icon={Pencil}
                                                onClick={() => {
                                                    setEditingTpl({
                                                        id: t.id,
                                                        metaId: t.meta_id ?? null,
                                                        name: t.name,
                                                        language: t.language || "en",
                                                        category: String(t.category || "MARKETING").toUpperCase() === "UTILITY" ? "UTILITY" : "MARKETING",
                                                        status: t.status,
                                                        headerFormat: parsed.headerFormat,
                                                        headerText: parsed.headerText,
                                                        body: parsed.body || t.body_text || "",
                                                        samples: parsed.samples,
                                                        footer: parsed.footer,
                                                        buttons: parsed.buttons,
                                                        trackedLinks: t.tracked_links ?? undefined,
                                                        kind: parsed.kind,
                                                        variableType: parsed.variableType,
                                                        headerSample: parsed.headerSample,
                                                        offerText: parsed.offerText,
                                                        offerExpires: parsed.offerExpires,
                                                        bindings: t.variable_bindings ?? {},
                                                    });
                                                    requestAnimationFrame(() => builderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
                                                }}
                                            >
                                                Edit
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </Card>
            </div>

            {previewing && (
                <Modal
                    open
                    onClose={() => setPreviewing(null)}
                    width={440}
                    title={<span className="font-mono text-[14px]">{previewing.name}</span>}
                    description={`${(previewing.category || "").toLowerCase()} · ${previewing.language}`}
                    footer={
                        <Button size="sm" variant="ghost" onClick={() => setPreviewing(null)}>
                            Close
                        </Button>
                    }
                >
                    <WaPreview
                        {...buildPreviewFromTemplate(
                            parseTemplateComponents(previewing.components, { body_text: previewing.body_text }),
                            parseTemplateComponents(previewing.components, { body_text: previewing.body_text }).samples,
                        )}
                    />
                </Modal>
            )}

            <div ref={builderRef} data-guide="wa-template-builder">
                <TemplateBuilder
                    existing={(rows ?? []).filter((r) => r.body_text).map((r) => ({ name: r.name, body: String(r.body_text), footer: footerOf(r) }))}
                    connectionId={numberId || null}
                    editing={editingTpl}
                    onCancelEdit={() => setEditingTpl(null)}
                    onSubmitted={(t) => {
                        if (t.length) setAll(t);
                        setEditingTpl(null);
                    }}
                />
            </div>
        </div>
    );
}
