"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { Bot, Check, CheckCheck, Clock, Hand, Info, MessageSquare, PlayCircle, RefreshCw, Search, Send, ShieldOff, Sparkles, TriangleAlert } from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Input, Page, PageHeader, Select, Textarea, cx, fmtDate, toast } from "@/components/saas/ui";

/**
 * WhatsApp conversations: one thread per contact, the 24-hour reply window shown on each, free-text
 * replies (with an AI draft) while the window is open, and an approved template once it has closed.
 */
const ACCENT = "#10B981";

type Conversation = {
    contact: string;
    name: string | null;
    lead_id: string | null;
    last_body: string | null;
    last_at: string;
    last_direction: "inbound" | "outbound";
    last_status: string;
    unanswered: number;
    window_open: boolean;
    /** which of the workspace's numbers this chat is on, when it has several */
    number?: string | null;
};
type Message = {
    id: string;
    direction: "inbound" | "outbound";
    status: string;
    body: string | null;
    sent_at: string;
    message_type: string | null;
    error: string | null;
    campaign_id: string | null;
    ai: boolean;
    failure: { reason: string; guidance: string; category: string } | null;
};
type Thread = {
    contact: string;
    lead: { id: string; first_name: string | null; last_name: string | null; company: string | null; job_title: string | null; email: string | null; whatsapp_status: string | null } | null;
    hold: { until: string | null; reason: string | null; created_at: string } | null;
    opted_out: boolean;
    window: { windowOpen: boolean; windowExpiresAt: string | null; remainingMs: number };
    messages: Message[];
};
type Template = { name: string; language: string; status: string; body_text?: string | null };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json as T;
}

const placeholderCount = (body?: string | null) => {
    const nums = [...String(body || "").matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
    return nums.length ? Math.max(...nums) : 0;
};

const hoursLeft = (ms: number) => {
    const h = Math.floor(ms / 3600_000);
    return h >= 1 ? `${h}h` : `${Math.max(1, Math.round(ms / 60_000))}m`;
};

export function WhatsAppConversations() {
    const [list, setList] = useState<Conversation[] | null>(null);
    const [q, setQ] = useState("");
    const [query, setQuery] = useState("");
    const [active, setActive] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const t = setTimeout(() => setQuery(q), 300);
        return () => clearTimeout(t);
    }, [q]);

    const loadList = useCallback(() => {
        api<{ conversations: Conversation[] }>(`/api/whatsapp/conversations${query ? `?q=${encodeURIComponent(query)}` : ""}`)
            .then((d) => {
                setList(d.conversations);
                setError(null);
            })
            .catch((e: Error) => setError(e.message));
    }, [query]);

    useEffect(() => {
        loadList();
        const t = setInterval(loadList, 30_000);
        return () => clearInterval(t);
    }, [loadList]);

    useEffect(() => {
        if (!active && list?.length && window.matchMedia("(min-width: 1024px)").matches) setActive(list[0].contact);
    }, [list, active]);

    return (
        <Page>
            <PageHeader
                icon={FaWhatsapp}
                accent={ACCENT}
                eyebrow="WhatsApp · Conversations"
                title="Conversations"
                description="Every WhatsApp chat with your leads, newest first. Reply freely for 24 hours after their last message; after that, use an approved template."
                actions={
                    <Button variant="ghost" icon={RefreshCw} onClick={loadList}>
                        Refresh
                    </Button>
                }
            />
            {error && <Callout tone="red" icon={TriangleAlert} title="Could not load">{error}</Callout>}
            <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
                <Card className={cx(active && "hidden lg:block")}>
                    <div className="relative mb-3">
                        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
                        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or number" className="pl-8" />
                    </div>
                    {list === null ? (
                        <p className="py-8 text-center text-[12.5px] text-fg-3">Loading…</p>
                    ) : list.length === 0 ? (
                        <EmptyState icon={MessageSquare} title="No conversations" description={query ? "Nothing matches that search." : "Messages you send and replies you get will show here."} />
                    ) : (
                        <div className="max-h-[68vh] divide-y overflow-y-auto" style={{ borderColor: "var(--line)" }}>
                            {list.map((c) => (
                                <button
                                    key={c.contact}
                                    type="button"
                                    onClick={() => setActive(c.contact)}
                                    className={cx("flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left", active === c.contact && "glass-inset")}
                                >
                                    <span className="relative mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ background: "rgba(16,185,129,0.14)", color: ACCENT }}>
                                        <FaWhatsapp size={15} />
                                        {c.window_open && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full" style={{ background: ACCENT }} title="Reply window open" />}
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="flex items-center justify-between gap-2">
                                            <span className="truncate text-[13px] font-semibold text-fg">{c.name || c.contact}</span>
                                            <span className="shrink-0 text-[11px] text-fg-3">{fmtDate(c.last_at, true)}</span>
                                        </span>
                                        <span className="flex items-center justify-between gap-2">
                                            <span className="truncate text-[12px] text-fg-3">
                                                {c.last_direction === "outbound" ? "You: " : ""}
                                                {c.last_body || "(no text)"}
                                            </span>
                                            {c.unanswered > 0 && <Badge tone="green">{c.unanswered}</Badge>}
                                        </span>
                                        {c.number && <span className="block truncate text-[11px] text-fg-3">on {c.number}</span>}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </Card>
                {active ? (
                    <ThreadView key={active} contact={active} onBack={() => setActive(null)} onChanged={loadList} />
                ) : (
                    <Card className="hidden lg:block">
                        <EmptyState icon={MessageSquare} title="Pick a conversation" description="Choose a chat on the left to read it and reply." />
                    </Card>
                )}
            </div>
        </Page>
    );
}

function ThreadView({ contact, onBack, onChanged }: { contact: string; onBack: () => void; onChanged: () => void }) {
    const [t, setT] = useState<Thread | null>(null);
    const [error, setError] = useState<string | null>(null);
    const bottom = useRef<HTMLDivElement>(null);

    const load = useCallback(() => {
        api<Thread>(`/api/whatsapp/conversations?contact=${encodeURIComponent(contact)}`)
            .then((d) => {
                setT(d);
                setError(null);
            })
            .catch((e: Error) => setError(e.message));
    }, [contact]);

    useEffect(() => {
        load();
        const i = setInterval(load, 15_000);
        return () => clearInterval(i);
    }, [load]);
    useEffect(() => bottom.current?.scrollIntoView({ block: "end" }), [t?.messages.length]);

    const sent = () => {
        load();
        onChanged();
    };
    const name = t?.lead ? [t.lead.first_name, t.lead.last_name].filter(Boolean).join(" ") : "";

    return (
        <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--line)" }}>
                <div className="min-w-0">
                    <button type="button" className="mb-1 text-[12px] text-fg-3 lg:hidden" onClick={onBack}>
                        ← All conversations
                    </button>
                    <p className="truncate text-[15px] font-semibold text-fg">{name || contact}</p>
                    <p className="truncate text-[12px] text-fg-3">
                        {name ? contact : ""}
                        {t?.lead?.company ? ` · ${t.lead.company}` : ""}
                        {t?.lead?.job_title ? ` · ${t.lead.job_title}` : ""}
                    </p>
                </div>
                {t && (
                    <div className="flex flex-wrap items-center gap-2">
                        <Handoff contact={contact} hold={t.hold} onChange={load} />
                        {t.lead?.whatsapp_status === "not_on_whatsapp" && (
                            <Badge tone="red" dot>
                                <span title="Meta returned error 131026 for this number. Campaigns skip it.">Not on WhatsApp</span>
                            </Badge>
                        )}
                    </div>
                )}
                {t &&
                    (t.opted_out ? (
                        <Badge tone="red" dot>Opted out</Badge>
                    ) : t.window.windowOpen ? (
                        <Badge tone="green" dot>Reply window open · {hoursLeft(t.window.remainingMs)} left</Badge>
                    ) : (
                        <Badge tone="amber" dot>Window closed · templates only</Badge>
                    ))}
            </div>
            {error && <Callout tone="red" title="Could not load">{error}</Callout>}
            <div className="max-h-[52vh] min-h-[240px] space-y-2 overflow-y-auto pr-1">
                {t === null ? (
                    <p className="py-8 text-center text-[12.5px] text-fg-3">Loading…</p>
                ) : (
                    t.messages.map((m) => <Bubble key={m.id} m={m} />)
                )}
                <div ref={bottom} />
            </div>
            {t && (
                <div className="mt-3 border-t pt-3" style={{ borderColor: "var(--line)" }}>
                    {t.opted_out ? (
                        <p className="flex items-center gap-2 text-[12.5px] text-fg-3">
                            <ShieldOff size={14} /> This number asked not to get WhatsApp messages, so nothing can be sent to it.
                        </p>
                    ) : t.window.windowOpen ? (
                        <TextComposer contact={contact} onSent={sent} />
                    ) : (
                        <TemplateComposer contact={contact} lead={t.lead} onSent={sent} />
                    )}
                </div>
            )}
        </Card>
    );
}

function Bubble({ m }: { m: Message }) {
    const out = m.direction === "outbound";
    const Tick = m.status === "read" || m.status === "replied" ? CheckCheck : m.status === "delivered" ? CheckCheck : Check;
    return (
        <div className={cx("flex", out ? "justify-end" : "justify-start")}>
            <div
                className="max-w-[78%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed text-fg"
                style={{ background: out ? "rgba(16,185,129,0.14)" : "var(--surface-2, rgba(148,163,184,0.12))" }}
            >
                {(m.ai || m.message_type === "template") && (
                    <p className="mb-1 flex items-center gap-1 text-[10.5px] font-medium text-fg-3">
                        {m.ai ? <Bot size={11} /> : null}
                        {m.ai ? "AI reply" : "Template"}
                        {m.campaign_id ? " · campaign" : ""}
                    </p>
                )}
                {m.body || "(no text)"}
                <p className="mt-1 flex items-center justify-end gap-1 text-[10.5px] text-fg-3">
                    {fmtDate(m.sent_at, true)}
                    {out && m.status !== "failed" && <Tick size={12} style={{ color: m.status === "read" || m.status === "replied" ? "#3B82F6" : undefined }} />}
                    {out && m.status === "failed" && <span className="text-danger">Not delivered</span>}
                </p>
                {m.failure ? (
                    <p className="mt-1 flex items-start gap-1 text-[11.5px] text-danger" title={m.failure.guidance}>
                        <Info size={12} className="mt-[2px] shrink-0" />
                        <span>
                            {m.failure.reason} <span className="text-fg-3">{m.failure.guidance}</span>
                        </span>
                    </p>
                ) : (
                    m.error && <p className="mt-1 text-[11.5px] text-danger">{m.error}</p>
                )}
            </div>
        </div>
    );
}

function TextComposer({ contact, onSent }: { contact: string; onSent: () => void }) {
    const [text, setText] = useState("");
    const [busy, setBusy] = useState<"ai" | "send" | null>(null);
    const draft = async () => {
        setBusy("ai");
        try {
            const j = await api<{ text: string }>("/api/whatsapp/ai-draft", { method: "POST", body: JSON.stringify({ to: contact }) });
            setText(j.text || "");
        } catch (e: any) {
            toast("Couldn't write a reply", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    const send = async () => {
        if (!text.trim()) return;
        setBusy("send");
        try {
            await api("/api/whatsapp/send", { method: "POST", body: JSON.stringify({ to: contact, text: text.trim() }) });
            setText("");
            onSent();
        } catch (e: any) {
            toast("Not sent", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    return (
        <div className="space-y-2">
            <Textarea
                rows={3}
                value={text}
                maxLength={4096}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
                }}
                placeholder="Write a reply (Ctrl+Enter to send)"
            />
            <div className="flex gap-2">
                <Button size="sm" variant="ghost" icon={Sparkles} loading={busy === "ai"} disabled={!!busy} onClick={draft}>
                    Write with AI
                </Button>
                <Button size="sm" variant="primary" icon={Send} loading={busy === "send"} disabled={!!busy || !text.trim()} onClick={send}>
                    Send
                </Button>
            </div>
        </div>
    );
}

function TemplateComposer({ contact, lead, onSent }: { contact: string; lead: Thread["lead"]; onSent: () => void }) {
    const [templates, setTemplates] = useState<Template[] | null>(null);
    const [name, setName] = useState("");
    const [params, setParams] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        api<{ templates: Template[] }>("/api/integrations/whatsapp/templates")
            .then((d) => setTemplates((d.templates || []).filter((x) => x.status === "APPROVED")))
            .catch(() => setTemplates([]));
    }, []);
    const tpl = useMemo(() => templates?.find((x) => x.name === name) ?? null, [templates, name]);
    useEffect(() => {
        const n = placeholderCount(tpl?.body_text);
        const guess = [lead?.first_name || "", lead?.company || ""];
        setParams(Array.from({ length: n }, (_, i) => guess[i] ?? ""));
    }, [tpl, lead]);

    const preview = tpl?.body_text ? tpl.body_text.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, d) => params[Number(d) - 1] || `{{${d}}}`) : "";
    const send = async () => {
        if (!tpl) return;
        setBusy(true);
        try {
            await api("/api/whatsapp/send", {
                method: "POST",
                body: JSON.stringify({ to: contact, template: { name: tpl.name, language: tpl.language, bodyParams: params.map((p) => p.trim() || "-") }, ...(lead?.id ? { leadId: lead.id } : {}) }),
            });
            onSent();
        } catch (e: any) {
            toast("Not sent", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    if (templates === null) return <p className="text-[12.5px] text-fg-3">Loading templates…</p>;
    if (!templates.length)
        return (
            <p className="flex items-center gap-2 text-[12.5px] text-fg-3">
                <Clock size={14} /> The 24-hour window has closed and no template is approved yet. Templates are on the WhatsApp settings page.
            </p>
        );
    return (
        <div className="space-y-2">
            <p className="text-[12px] text-fg-3">More than 24 hours since their last message, so Meta only allows an approved template.</p>
            <Select value={name} onChange={(e) => setName(e.target.value)} options={[{ value: "", label: "Choose a template" }, ...templates.map((x) => ({ value: x.name, label: x.name }))]} />
            {params.map((p, i) => (
                <Input key={i} value={p} onChange={(e) => setParams(params.map((v, j) => (j === i ? e.target.value : v)))} placeholder={`Value for {{${i + 1}}}`} />
            ))}
            {preview && <div className="glass-inset whitespace-pre-wrap rounded-xl px-3 py-2 text-[12.5px] text-fg">{preview}</div>}
            <Button size="sm" variant="primary" icon={Send} loading={busy} disabled={!tpl || busy} onClick={send}>
                Send template
            </Button>
        </div>
    );
}

const HOLD_DAYS = [1, 2, 3, 7, 14, 30];

/**
 * Take over a conversation: campaign steps and AI replies stop for that many days, or for good.
 * You can keep chatting from here while it's paused.
 */
function Handoff({ contact, hold, onChange }: { contact: string; hold: Thread["hold"]; onChange: () => void }) {
    const [busy, setBusy] = useState(false);
    const run = async (fn: () => Promise<unknown>, done: string) => {
        setBusy(true);
        try {
            await fn();
            toast(done);
            onChange();
        } catch (e: any) {
            toast("Couldn't change the handoff", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };
    const pause = (choice: string) => {
        if (!choice) return;
        let days: number | null;
        if (choice === "forever") days = null;
        else if (choice === "custom") {
            const n = Number(prompt("Pause outreach for how many days? (1 to 365)", "5"));
            if (!Number.isInteger(n) || n < 1 || n > 365) return toast("Enter a whole number of days from 1 to 365", { tone: "error" });
            days = n;
        } else days = Number(choice);
        run(
            () => api("/api/whatsapp/holds", { method: "POST", body: JSON.stringify({ contact, days }) }),
            days === null ? "Outreach stopped for this contact" : `Outreach paused for ${days} day${days === 1 ? "" : "s"}`,
        );
    };
    if (hold) {
        return (
            <>
                <Badge tone="amber" dot>
                    <span title="Campaign steps and AI replies are paused for this contact. You can still write to them here.">
                        {hold.until ? `You're handling this · until ${fmtDate(hold.until)}` : "You're handling this · outreach stopped"}
                    </span>
                </Badge>
                <Button size="sm" variant="ghost" icon={PlayCircle} loading={busy} onClick={() => run(() => api(`/api/whatsapp/holds?contact=${encodeURIComponent(contact)}`, { method: "DELETE" }), "Outreach resumed")}>
                    Resume outreach
                </Button>
            </>
        );
    }
    return (
        <span className="inline-flex items-center gap-1" title="Pause campaign messages and AI replies to this contact while you handle the conversation yourself.">
            <Hand size={14} className="text-fg-3" />
            <Select
                className="w-[170px]"
                value=""
                disabled={busy}
                onChange={(e) => pause(e.target.value)}
                options={[
                    { value: "", label: "Take over…" },
                    ...HOLD_DAYS.map((d) => ({ value: String(d), label: `Pause ${d} day${d === 1 ? "" : "s"}` })),
                    { value: "custom", label: "Pause for custom days" },
                    { value: "forever", label: "Stop outreach for good" },
                ]}
            />
        </span>
    );
}
