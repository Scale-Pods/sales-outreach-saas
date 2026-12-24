"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { Bot, Check, CheckCheck, Clock, Hand, Info, MessageSquare, PauseCircle, PlayCircle, RefreshCw, Search, Send, ShieldOff, Sparkles, TriangleAlert } from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Field, Input, Modal, Page, PageHeader, Select, Textarea, cx, fmtDate, toast } from "@/components/saas/ui";
import { rowSlots, type RawMetaComponent } from "@/lib/whatsapp/meta-template";
import { fillVariables } from "@/lib/whatsapp/template-rules";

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
    /** a person has taken over: the AI and campaign steps are paused */
    paused?: boolean;
    /** AI replies waiting for approval */
    drafts?: number;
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
    by: string | null;
    failure: { reason: string; guidance: string; category: string } | null;
};
type Draft = { id: string; body: string; status: "pending" | "scheduled"; send_at: string | null; trigger_name: string | null; created_at: string };
type Thread = {
    contact: string;
    lead: { id: string; first_name: string | null; last_name: string | null; company: string | null; job_title: string | null; email: string | null; whatsapp_status: string | null } | null;
    hold: { until: string | null; reason: string | null; created_at: string; created_by_email?: string | null } | null;
    ai: { mode: "off" | "approval" | "auto"; paused: boolean };
    drafts: Draft[];
    stats: { inbound: number; outbound: number; total: number };
    opted_out: boolean;
    window: { windowOpen: boolean; windowExpiresAt: string | null; remainingMs: number };
    messages: Message[];
};
type Template = { name: string; language: string; status: string; category?: string | null; body_text?: string | null; components?: RawMetaComponent[] | null; parameter_format?: string | null };

const templateKey = (t: Template) => `${t.name}|${t.language || "en"}`;
/** The language is shown only when the name alone would be ambiguous. */
const templateLabel = (t: Template, all: Template[]) => (all.filter((x) => x.name === t.name).length > 1 ? `${t.name} (${t.language})` : t.name);

async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json as T;
}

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

    // the alert e-mail's link: ?contact=+91… opens that chat, &take_over=1 opens "Pause AI" on it
    const [takeOver, setTakeOver] = useState(false);
    useEffect(() => {
        const sp = new URLSearchParams(window.location.search);
        const c = sp.get("contact");
        if (c) {
            setActive(c.trim());
            setTakeOver(sp.get("take_over") === "1");
        }
    }, []);
    const open = (c: string | null) => {
        setActive(c);
        setTakeOver(false);
        const url = new URL(window.location.href);
        url.search = c ? `?contact=${encodeURIComponent(c)}` : "";
        history.replaceState(null, "", url.toString());
    };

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
                description="Every WhatsApp chat with your leads, newest first. Take over from the AI to reply yourself: free text for 24 hours after their last message, an approved template after that."
                actions={
                    <Button variant="ghost" icon={RefreshCw} onClick={loadList}>
                        Refresh
                    </Button>
                }
            />
            {error && <Callout tone="red" icon={TriangleAlert} title="Could not load">{error}</Callout>}
            <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
                <Card className={cx(active && "hidden lg:block")}>
                    <div className="relative mb-3">
                        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
                        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or number" className="!pl-8" />
                    </div>
                    {list === null ? (
                        <div className="space-y-2 py-2 animate-pulse" aria-busy="true" aria-label="Loading conversations">
                            {[0, 1, 2, 3, 4].map((i) => (
                                <div key={i} className="flex items-start gap-3 px-2 py-2">
                                    <div className="h-8 w-8 shrink-0 rounded-full bg-tint/[0.08]" />
                                    <div className="min-w-0 flex-1 space-y-1.5 pt-0.5">
                                        <div className="h-3.5 w-28 rounded bg-tint/[0.08]" />
                                        <div className="h-3 w-44 max-w-full rounded bg-tint/[0.06]" />
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : list.length === 0 ? (
                        <EmptyState icon={MessageSquare} title="No conversations" description={query ? "Nothing matches that search." : "Messages you send and replies you get will show here."} />
                    ) : (
                        <div className="max-h-[68vh] space-y-0.5 overflow-y-auto">
                            {list.map((c) => (
                                <button
                                    key={c.contact}
                                    type="button"
                                    onClick={() => open(c.contact)}
                                    className={cx("flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left transition-all duration-150 hover:bg-tint/[0.04] active:scale-[0.99]", active === c.contact && "glass-inset")}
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
                                            <span className="flex shrink-0 items-center gap-1">
                                                {c.drafts ? <Badge tone="blue">Draft</Badge> : null}
                                                {c.paused ? <Badge tone="amber">You</Badge> : null}
                                                {c.unanswered > 0 && <Badge tone="green">{c.unanswered}</Badge>}
                                            </span>
                                        </span>
                                        {c.number && <span className="block truncate text-[11px] text-fg-3">on {c.number}</span>}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </Card>
                {active ? (
                    <ThreadView key={active} contact={active} takeOver={takeOver} onBack={() => open(null)} onChanged={loadList} />
                ) : (
                    <Card className="hidden lg:block">
                        <EmptyState icon={MessageSquare} title="Pick a conversation" description="Choose a chat on the left to read it and reply." />
                    </Card>
                )}
            </div>
        </Page>
    );
}

function ThreadView({ contact, takeOver, onBack, onChanged }: { contact: string; takeOver?: boolean; onBack: () => void; onChanged: () => void }) {
    const [t, setT] = useState<Thread | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pausing, setPausing] = useState(false);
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
    useEffect(() => {
        bottom.current?.scrollIntoView({ block: "end" });
    }, [t?.messages.length]);
    // from the alert e-mail's "Take over" link
    useEffect(() => {
        if (takeOver && t && !t.hold) setPausing(true);
    }, [takeOver, t]);

    const changed = () => {
        load();
        onChanged();
    };
    const name = t?.lead ? [t.lead.first_name, t.lead.last_name].filter(Boolean).join(" ") : "";
    const aiReplies = t?.ai.mode === "auto";
    const locked = Boolean(t && aiReplies && !t.hold);

    return (
        <Card>
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--line)" }}>
                <div className="min-w-0">
                    <button type="button" className="mb-1 text-[12px] text-fg-3 lg:hidden" onClick={onBack}>
                        ← All conversations
                    </button>
                    <p className="truncate text-[15px] font-semibold text-fg">{name || contact}</p>
                    <p className="truncate text-[12px] text-fg-3">
                        {name ? contact : ""}
                        {t?.lead?.email ? ` · ${t.lead.email}` : ""}
                        {t?.lead?.company ? ` · ${t.lead.company}` : ""}
                    </p>
                </div>
                {t && (
                    <div className="flex flex-wrap items-center gap-2">
                        <AiBadge t={t} />
                        {t.lead?.whatsapp_status === "not_on_whatsapp" && (
                            <Badge tone="red" dot>
                                <span title="Meta returned error 131026 for this number. Campaigns skip it.">Not on WhatsApp</span>
                            </Badge>
                        )}
                        {t.opted_out && <Badge tone="red" dot>Opted out</Badge>}
                        {t.hold ? (
                            <ResumeButton contact={contact} onDone={changed} />
                        ) : (
                            <Button size="sm" variant="secondary" icon={PauseCircle} onClick={() => setPausing(true)}>
                                Pause AI
                            </Button>
                        )}
                    </div>
                )}
            </div>
            {error && <Callout tone="red" title="Could not load">{error}</Callout>}
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_220px]">
                <div className="min-w-0">
                    {t?.hold && (
                        <p className="glass-inset mb-2 flex items-start gap-2 rounded-xl px-3 py-2 text-[12px] text-fg-2">
                            <Hand size={14} className="mt-[1px] shrink-0" />
                            <span>
                                {t.hold.until ? `You're handling this chat until ${fmtDate(t.hold.until, true)}.` : "You're handling this chat until someone resumes the AI."} The AI and campaign steps stay quiet
                                for this contact.
                                {t.hold.created_by_email ? ` Paused by ${t.hold.created_by_email}.` : ""}
                                {t.hold.reason ? ` Reason: ${t.hold.reason}` : ""}
                            </span>
                        </p>
                    )}
                    <div className="max-h-[52vh] min-h-[240px] space-y-2 overflow-y-auto pr-1">
                        {t === null ? (
                            <div className="space-y-3 py-4 animate-pulse" aria-busy="true" aria-label="Loading messages">
                                <div className="h-12 w-2/3 rounded-xl bg-tint/[0.06]" />
                                <div className="ml-auto h-10 w-1/2 rounded-xl bg-tint/[0.08]" />
                                <div className="h-14 w-3/5 rounded-xl bg-tint/[0.06]" />
                            </div>
                        ) : t.messages.map((m) => <Bubble key={m.id} m={m} />)}
                        <div ref={bottom} />
                    </div>
                    {t && t.drafts.length > 0 && !t.opted_out && <DraftCard draft={t.drafts[0]} onDone={changed} />}
                    {t && (
                        <div className="mt-3 border-t pt-3" style={{ borderColor: "var(--line)" }}>
                            {t.opted_out ? (
                                <p className="flex items-center gap-2 text-[12.5px] text-fg-3">
                                    <ShieldOff size={14} /> This number asked not to get WhatsApp messages, so nothing can be sent to it.
                                </p>
                            ) : locked && t.window.windowOpen ? (
                                <div className="glass-inset flex flex-col gap-2 rounded-xl px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                                    <p className="flex items-center gap-2 text-[12.5px] text-fg-2">
                                        <Bot size={14} className="shrink-0" /> The AI is replying to this customer. Take over to reply yourself.
                                    </p>
                                    <Button size="sm" variant="primary" icon={Hand} onClick={() => setPausing(true)}>
                                        Take over
                                    </Button>
                                </div>
                            ) : t.window.windowOpen ? (
                                <>
                                    <p className="mb-2 text-[12px] text-fg-3">
                                        Customer wrote within 24 hours. You can reply freely until {fmtDate(t.window.windowExpiresAt ?? Date.now(), true)} ({hoursLeft(t.window.remainingMs)} left).
                                    </p>
                                    <TextComposer contact={contact} onSent={changed} />
                                </>
                            ) : (
                                <TemplateComposer contact={contact} lead={t.lead} onSent={changed} />
                            )}
                        </div>
                    )}
                </div>
                {t && (
                    <aside className="hidden space-y-3 xl:block">
                        <div className="glass-inset rounded-xl p-3">
                            <p className="mb-1 text-[11.5px] font-semibold text-fg-3">Lead</p>
                            <p className="text-[12.5px] text-fg">{name || "Not in your leads"}</p>
                            <p className="break-all text-[12px] text-fg-3">{contact}</p>
                            {t.lead?.email && <p className="break-all text-[12px] text-fg-3">{t.lead.email}</p>}
                            {t.lead?.job_title && <p className="text-[12px] text-fg-3">{t.lead.job_title}</p>}
                        </div>
                        <div className="glass-inset space-y-1 rounded-xl p-3 text-[12px]">
                            <p className="mb-1 text-[11.5px] font-semibold text-fg-3">Activity</p>
                            <p className="flex justify-between text-fg-2">
                                <span>Total messages</span>
                                <span className="font-semibold text-fg">{t.stats.total}</span>
                            </p>
                            <p className="flex justify-between text-fg-2">
                                <span>From them</span>
                                <span className="font-semibold text-fg">{t.stats.inbound}</span>
                            </p>
                            <p className="flex justify-between text-fg-2">
                                <span>From you</span>
                                <span className="font-semibold text-fg">{t.stats.outbound}</span>
                            </p>
                        </div>
                    </aside>
                )}
            </div>
            {pausing && (
                <PauseDialog
                    contact={contact}
                    onClose={() => setPausing(false)}
                    onDone={() => {
                        setPausing(false);
                        changed();
                    }}
                />
            )}
        </Card>
    );
}

/** Who is answering this customer right now. */
function AiBadge({ t }: { t: Thread }) {
    if (t.hold) return <Badge tone="amber" dot>You're handling it</Badge>;
    if (t.ai.mode === "auto") return <Badge tone="green" dot>AI active</Badge>;
    if (t.ai.mode === "approval") return <Badge tone="blue" dot>AI drafts, you approve</Badge>;
    return <Badge tone="slate" dot>AI off</Badge>;
}

function ResumeButton({ contact, onDone }: { contact: string; onDone: () => void }) {
    const [busy, setBusy] = useState(false);
    return (
        <Button
            size="sm"
            variant="secondary"
            icon={PlayCircle}
            loading={busy}
            onClick={async () => {
                setBusy(true);
                try {
                    await api(`/api/whatsapp/holds?contact=${encodeURIComponent(contact)}`, { method: "DELETE" });
                    toast("Handed back to the AI", { description: "AI replies and campaign steps resume for this contact." });
                    onDone();
                } catch (e: any) {
                    toast("Couldn't resume", { description: e.message, tone: "error" });
                } finally {
                    setBusy(false);
                }
            }}
        >
            Resume AI
        </Button>
    );
}

const PAUSE_DAYS = [1, 3, 7, 14, 30];

/** Take over a chat: the AI and campaign steps stay quiet for that many days, or until someone resumes. */
function PauseDialog({ contact, onClose, onDone }: { contact: string; onClose: () => void; onDone: () => void }) {
    const [days, setDays] = useState<number>(7);
    const [custom, setCustom] = useState("");
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState<"days" | "forever" | null>(null);
    const chosen = custom ? Number(custom) : days;
    const validDays = Number.isInteger(chosen) && chosen >= 1 && chosen <= 365;
    const save = async (forever: boolean) => {
        setBusy(forever ? "forever" : "days");
        try {
            await api("/api/whatsapp/holds", { method: "POST", body: JSON.stringify({ contact, days: forever ? null : chosen, reason: reason.trim() || undefined }) });
            toast(forever ? "AI paused until you resume it" : `AI paused for ${chosen} day${chosen === 1 ? "" : "s"}`, { description: "You can reply from here now." });
            onDone();
        } catch (e: any) {
            toast("Couldn't pause the AI", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    return (
        <Modal
            open
            onClose={onClose}
            width={480}
            title="Pause AI for this customer"
            description="While paused, their messages are still saved, but the AI doesn't reply and no campaign step goes to them. You reply from here."
            footer={
                <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="secondary" loading={busy === "forever"} disabled={!!busy} onClick={() => save(true)}>
                        Pause until I resume
                    </Button>
                    <Button size="sm" variant="primary" loading={busy === "days"} disabled={!!busy || !validDays} onClick={() => save(false)}>
                        Pause {validDays ? `${chosen} day${chosen === 1 ? "" : "s"}` : ""}
                    </Button>
                </div>
            }
        >
            <div className="space-y-4">
                <div>
                    <p className="mb-2 text-[11.5px] font-semibold text-fg-3">Pause for</p>
                    <div className="flex flex-wrap gap-2">
                        {PAUSE_DAYS.map((d) => (
                            <button
                                key={d}
                                type="button"
                                onClick={() => {
                                    setDays(d);
                                    setCustom("");
                                }}
                                className={cx("rounded-full border px-3 py-1 text-[12.5px]", !custom && days === d ? "text-white" : "text-fg-2")}
                                style={!custom && days === d ? { background: ACCENT, borderColor: ACCENT } : { borderColor: "var(--line)" }}
                            >
                                {d} day{d === 1 ? "" : "s"}
                            </button>
                        ))}
                        <Input className="!w-[140px]" inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="Custom days" />
                    </div>
                    {custom && !validDays && <p className="mt-1 text-[12px] text-danger">Enter 1 to 365 days.</p>}
                </div>
                <Field label="Reason (optional)">
                    <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Handling by phone" />
                </Field>
            </div>
        </Modal>
    );
}

/** An AI reply waiting for a person: send it as is, edit it first, or dismiss it. */
function DraftCard({ draft, onDone }: { draft: Draft; onDone: () => void }) {
    const [text, setText] = useState(draft.body);
    const [busy, setBusy] = useState<"send" | "dismiss" | null>(null);
    const act = async (action: "send" | "dismiss") => {
        setBusy(action);
        try {
            await api("/api/whatsapp/drafts", { method: "POST", body: JSON.stringify({ id: draft.id, action, ...(action === "send" ? { text: text.trim() } : {}) }) });
            toast(action === "send" ? "Reply sent" : "Draft dismissed");
            onDone();
        } catch (e: any) {
            toast(action === "send" ? "Not sent" : "Couldn't dismiss", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    const scheduled = draft.status === "scheduled";
    return (
        <div className="mt-3 rounded-xl border p-3" style={{ borderColor: "rgba(59,130,246,0.35)", background: "rgba(59,130,246,0.06)" }}>
            <p className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-fg-2">
                <Sparkles size={13} />
                {scheduled ? `AI reply scheduled for ${fmtDate(draft.send_at ?? draft.created_at, true)}` : "AI reply waiting for your approval"}
                {draft.trigger_name ? <span className="text-fg-3">· {draft.trigger_name}</span> : null}
            </p>
            <Textarea rows={3} value={text} maxLength={4096} onChange={(e) => setText(e.target.value)} />
            <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="primary" icon={Send} loading={busy === "send"} disabled={!!busy || !text.trim()} onClick={() => act("send")}>
                    {scheduled ? "Send now" : text.trim() !== draft.body.trim() ? "Send edited reply" : "Send"}
                </Button>
                <Button size="sm" variant="ghost" loading={busy === "dismiss"} disabled={!!busy} onClick={() => act("dismiss")}>
                    {scheduled ? "Cancel" : "Dismiss"}
                </Button>
            </div>
        </div>
    );
}

/** Customer, AI (approved by whom), a person by e-mail, a template or a campaign step. */
function senderLabel(m: Message) {
    if (m.direction === "inbound") return "Customer";
    if (m.ai) return m.by ? `AI · approved by ${m.by}` : "AI reply";
    if (m.campaign_id) return m.message_type === "template" ? "Campaign · template" : "Campaign";
    if (m.by) return `Staff · ${m.by}${m.message_type === "template" ? " · template" : ""}`;
    return m.message_type === "template" ? "Template" : "Sent";
}

function Bubble({ m }: { m: Message }) {
    const out = m.direction === "outbound";
    const Tick = m.status === "read" || m.status === "replied" ? CheckCheck : m.status === "delivered" ? CheckCheck : Check;
    return (
        <div className={cx("flex", out ? "justify-end" : "justify-start")}>
            <div
                className="max-w-[85%] whitespace-pre-wrap break-words [overflow-wrap:anywhere] sm:max-w-[78%] rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed text-fg"
                style={{ background: out ? "rgba(16,185,129,0.14)" : "rgb(var(--tint) / 0.07)" }}
            >
                <p className="mb-1 flex items-center gap-1 text-[10.5px] font-medium uppercase tracking-wide text-fg-3">
                    {senderLabel(m)}
                </p>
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
    // "name|language": the same template name can exist in several languages
    const [picked, setPicked] = useState("");
    const [params, setParams] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        api<{ templates: Template[] }>("/api/integrations/whatsapp/templates")
            .then((d) => setTemplates((d.templates || []).filter((x) => x.status === "APPROVED" && String(x.category || "").toUpperCase() !== "AUTHENTICATION")))
            .catch(() => setTemplates([]));
    }, []);
    const tpl = useMemo(() => templates?.find((x) => templateKey(x) === picked) ?? null, [templates, picked]);
    const slots = useMemo(() => rowSlots(tpl), [tpl]);
    useEffect(() => {
        const guess = [lead?.first_name || "", lead?.company || ""];
        // only message text is guessed; a link, code, place or date is always typed
        setParams(rowSlots(tpl).map((s, i) => (s.kind === "body" ? (guess[i] ?? "") : "")));
    }, [tpl, lead]);

    const preview = tpl?.body_text ? fillVariables(tpl.body_text, params) : "";
    const missing = slots.some((s, i) => s.kind !== "body" && !s.optional && !params[i]?.trim());
    const send = async () => {
        if (!tpl) return;
        setBusy(true);
        try {
            await api("/api/whatsapp/send", {
                method: "POST",
                body: JSON.stringify({ to: contact, template: { name: tpl.name, language: tpl.language, bodyParams: params.map((p, i) =>
                        // a typed date and time is the person's own local time; send it with its offset
                        slots[i]?.kind === "expiry" && p ? new Date(p).toISOString() : p.trim() || (slots[i]?.kind === "body" ? "-" : ""),
                    ) }, ...(lead?.id ? { leadId: lead.id } : {}) }),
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
            <Select
                value={picked}
                onChange={(e) => setPicked(e.target.value)}
                options={[{ value: "", label: "Choose a template" }, ...templates.map((x) => ({ value: templateKey(x), label: templateLabel(x, templates) }))]}
            />
            {slots.map((s, i) => (
                <Input
                    key={s.key}
                    type={s.kind === "expiry" ? "datetime-local" : "text"}
                    value={params[i] ?? ""}
                    onChange={(e) => setParams(slots.map((_, j) => (j === i ? e.target.value : (params[j] ?? ""))))}
                    placeholder={`Value for ${s.label}${s.optional ? " (optional)" : ""}`}
                    aria-label={`Value for ${s.label}`}
                />
            ))}
            {preview && <div className="glass-inset whitespace-pre-wrap rounded-xl px-3 py-2 text-[12.5px] text-fg">{preview}</div>}
            <Button size="sm" variant="primary" icon={Send} loading={busy} disabled={!tpl || busy || missing} onClick={send}>
                Send template
            </Button>
        </div>
    );
}
