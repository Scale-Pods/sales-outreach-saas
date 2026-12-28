"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pollWhileVisible } from "@/lib/platform/poll-while-visible";
import { ArrowLeft, Check, CheckCheck, RefreshCw, Search, Send, Wand2 } from "lucide-react";
import { Button, Callout, Field, Input, Modal, Page, PageHeader, Select, Textarea, cx, toast } from "@/components/saas/ui";
import { rowSlots, type RawMetaComponent } from "@/lib/whatsapp/meta-template";
import { fillVariables } from "@/lib/whatsapp/template-rules";
import { composerState } from "@/lib/whatsapp/chat";
import { AttachButton, ChatBar, FileView, NoteBubble, SavedReplies, inboxAction, type ChatFile, type ChatNote, type Inbox, type OptInInfo } from "@/components/whatsapp/chat-extras";
import { ReplyTagBadge, type OpenChatTag } from "@/components/whatsapp/reply-tag";
import { REPLY_TAGS, TAG_LABEL, type ChatTag, type ReplyTag } from "@/lib/whatsapp/reply-tags";
import { AiMark } from '@/components/platform/ai-mark';

/**
 * WhatsApp chats, laid out like a messaging app: the list on the left, the open chat on the right.
 * For 24 hours after a customer's message there is a box to type in (with an AI suggestion on request);
 * after that Meta only allows an approved template. Sending while the AI is answering takes the chat over.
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
    assigned_to?: string | null;
    assigned_email?: string | null;
    labels?: string[];
    /** what their replies say, or what a teammate chose */
    tag?: ReplyTag | null;
    tag_by?: ChatTag["by"];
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
    file?: ChatFile;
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
    assigned_to: string | null;
    labels: string[];
    reply_tag: OpenChatTag;
    notes: ChatNote[];
    /** null: not recorded here yet; false: no record */
    opt_in: OptInInfo | false | null;
    clicked_at: string | null;
};
type Template = { name: string; language: string; status: string; category?: string | null; body_text?: string | null; components?: RawMetaComponent[] | null; parameter_format?: string | null };

const NO_INBOX: Inbox = { ready: false, me: null, members: [], saved: [], labels: [] };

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

const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", TIME);
/** "Today", "Yesterday", "23 Dec", or with the year once it's an older one. */
function dayOf(iso: string) {
    const d = new Date(iso);
    const now = new Date();
    const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400_000);
    if (days === 0) return "Today";
    if (days === 1) return "Yesterday";
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}
/** "today at 18:52", "tomorrow at 09:00" or "26 Dec at 12:52". */
function whenText(iso: string) {
    const d = new Date(iso);
    const tomorrow = new Date(Date.now() + 86400_000).toDateString() === d.toDateString();
    const day = d.toDateString() === new Date().toDateString() ? "today" : tomorrow ? "tomorrow" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    return `${day} at ${timeOf(iso)}`;
}
const initials = (name: string | null) => (name || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "#";

function Avatar({ name }: { name: string | null }) {
    return (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tint/[0.08] text-[12px] font-semibold text-fg-2" aria-hidden>
            {initials(name)}
        </span>
    );
}

export function WhatsAppConversations() {
    const [list, setList] = useState<Conversation[] | null>(null);
    const [q, setQ] = useState("");
    const [query, setQuery] = useState("");
    const [active, setActive] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [inbox, setInbox] = useState<Inbox>(NO_INBOX);
    const [filter, setFilter] = useState("all");
    const [tagFilter, setTagFilter] = useState<ReplyTag | "all" | "none">("all");

    const loadInbox = useCallback(() => {
        api<Inbox>("/api/whatsapp/inbox")
            .then(setInbox)
            .catch(() => undefined);
    }, []);
    useEffect(() => loadInbox(), [loadInbox]);
    const changedInbox = () => {
        loadInbox();
        loadList();
    };

    const shown = useMemo(
        () =>
            list
                ?.filter((c) =>
                    filter === "waiting" ? c.unanswered > 0 : filter === "mine" ? c.assigned_to === inbox.me : filter === "unassigned" ? !c.assigned_to : filter.startsWith("label:") ? c.labels?.includes(filter.slice(6)) : true,
                )
                .filter((c) => (tagFilter === "all" ? true : tagFilter === "none" ? !c.tag : c.tag === tagFilter)) ?? null,
        [list, filter, tagFilter, inbox.me],
    );
    // only the tags some chat has, with how many; the picked one stays listed when its last chat changes
    const tagOptions = useMemo(() => {
        const count = (t: ReplyTag | null) => list?.filter((c) => (c.tag ?? null) === t).length ?? 0;
        return [
            { value: "all", label: "All reply tags" },
            ...REPLY_TAGS.filter((t) => count(t) > 0 || tagFilter === t).map((t) => ({ value: t, label: `${TAG_LABEL[t]} (${count(t)})` })),
            { value: "none", label: `No tag (${count(null)})` },
        ];
    }, [list, tagFilter]);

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
        return pollWhileVisible(loadList, 15_000);
    }, [loadList]);

    // the alert e-mail's link: ?contact=+91… opens that chat, &take_over=1 opens "Take over" on it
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
        <Page width="max-w-7xl">
            <PageHeader
                title="Conversations"
                description="Your WhatsApp chats. You can type a reply for 24 hours after a customer's message."
                actions={
                    <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadList}>
                        Refresh
                    </Button>
                }
            />
            {error && <Callout tone="red" title="Couldn't load your chats">{error}</Callout>}
            <div className="grid h-[calc(100dvh-262px)] min-h-[400px] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-lg border bg-surface lg:grid-cols-[320px_minmax(0,1fr)]" style={{ borderColor: "var(--line)" }}>
                <div className={cx("min-h-0 flex-col lg:flex lg:border-r", active ? "hidden" : "flex")} style={{ borderColor: "var(--line)" }}>
                    <div className="relative border-b p-3" style={{ borderColor: "var(--line)" }}>
                        <Search size={14} className="pointer-events-none absolute left-6 top-1/2 -translate-y-1/2 text-fg-3" />
                        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or number" aria-label="Search chats" className="!pl-8" />
                    </div>
                    <div className="grid grid-cols-2 gap-2 border-b px-3 py-2" style={{ borderColor: "var(--line)" }}>
                        <Select
                            aria-label="Which chats to show"
                            className="!min-h-[30px] !py-1 !text-[12px]"
                            value={filter}
                            onChange={(e) => setFilter(e.target.value)}
                            options={[
                                { value: "all", label: "All chats" },
                                { value: "waiting", label: "Waiting for a reply" },
                                ...(inbox.ready
                                    ? [{ value: "mine", label: "Assigned to me" }, { value: "unassigned", label: "Not assigned" }, ...inbox.labels.map((l) => ({ value: `label:${l}`, label: `Label: ${l}` }))]
                                    : []),
                            ]}
                        />
                        <Select aria-label="Which reply tag to show" className="!min-h-[30px] !py-1 !text-[12px]" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} options={tagOptions} />
                    </div>
                    <div className="sp-scroll min-h-0 flex-1 overflow-y-auto">
                        {shown === null ? (
                            <div className="animate-pulse" aria-busy="true" aria-label="Loading chats">
                                {[0, 1, 2, 3, 4].map((i) => (
                                    <div key={i} className="flex items-center gap-3 px-3 py-3">
                                        <div className="h-9 w-9 shrink-0 rounded-full bg-tint/[0.08]" />
                                        <div className="min-w-0 flex-1 space-y-1.5">
                                            <div className="h-3.5 w-28 rounded bg-tint/[0.08]" />
                                            <div className="h-3 w-44 max-w-full rounded bg-tint/[0.06]" />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : shown.length === 0 ? (
                            <p className="px-4 py-10 text-center text-[13px] text-fg-3">{query ? "No chat matches that search." : filter !== "all" || tagFilter !== "all" ? "No chat matches that filter." : "Messages you send and replies you get show here."}</p>
                        ) : (
                            shown.map((c) => (
                                <button
                                    key={c.contact}
                                    type="button"
                                    onClick={() => open(c.contact)}
                                    aria-current={active === c.contact}
                                    className={cx("flex w-full items-center gap-3 border-b px-3 py-3 text-left hover:bg-tint/[0.04]", active === c.contact && "bg-tint/[0.07]")}
                                    style={{ borderColor: "var(--line)" }}
                                >
                                    <Avatar name={c.name} />
                                    <span className="min-w-0 flex-1">
                                        <span className="flex items-baseline justify-between gap-2">
                                            <span className={cx("truncate text-[13.5px] text-fg", c.unanswered > 0 ? "font-semibold" : "font-medium")}>{c.name || c.contact}</span>
                                            <span className="shrink-0 text-[11px] text-fg-3">{dayOf(c.last_at) === "Today" ? timeOf(c.last_at) : dayOf(c.last_at)}</span>
                                        </span>
                                        <span className="flex items-center justify-between gap-2">
                                            <span className={cx("truncate text-[12.5px]", c.unanswered > 0 ? "text-fg-2" : "text-fg-3")}>
                                                {c.last_direction === "outbound" ? "You: " : ""}
                                                {c.last_body || "(no text)"}
                                            </span>
                                            {c.unanswered > 0 && (
                                                <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full px-1 text-[10.5px] font-semibold text-white" style={{ background: "#047857" }} title="Messages waiting for a reply">
                                                    {c.unanswered}
                                                </span>
                                            )}
                                        </span>
                                        {Boolean(c.tag || c.drafts || c.paused || c.number || c.assigned_email || c.labels?.length) && (
                                            <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
                                                {c.tag && <ReplyTagBadge tag={c.tag} by={c.tag_by} />}
                                                <span className="min-w-0 truncate text-[11px] text-fg-3">
                                                    {[c.drafts ? "Suggested reply ready" : "", c.paused ? "Your team is replying" : "", c.assigned_email ? (c.assigned_to === inbox.me ? "Yours" : c.assigned_email.split("@")[0]) : "", ...(c.labels ?? []), c.number ? `on ${c.number}` : ""].filter(Boolean).join(" · ")}
                                                </span>
                                            </span>
                                        )}
                                    </span>
                                </button>
                            ))
                        )}
                    </div>
                </div>
                {active ? (
                    <ThreadView key={active} contact={active} takeOver={takeOver} inbox={inbox} onBack={() => open(null)} onChanged={changedInbox} />
                ) : (
                    <div className="hidden items-center justify-center lg:flex">
                        <p className="text-[13px] text-fg-3">Pick a chat on the left to read it and reply.</p>
                    </div>
                )}
            </div>
        </Page>
    );
}

function ThreadView({ contact, takeOver, inbox, onBack, onChanged }: { contact: string; takeOver?: boolean; inbox: Inbox; onBack: () => void; onChanged: () => void }) {
    const [t, setT] = useState<Thread | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pausing, setPausing] = useState(false);
    const scroller = useRef<HTMLDivElement>(null);
    /** stay at the newest message, unless the person has scrolled up to read older ones */
    const atBottom = useRef(true);

    const load = useCallback(() => {
        api<Thread>(`/api/whatsapp/conversations?contact=${encodeURIComponent(contact)}`)
            .then((d) => {
                setT(d);
                setError(null);
            })
            .catch((e: Error) => setError(e.message));
    }, [contact]);

    // while they can be typed to, this is a live chat: look for new messages every few seconds
    const live = Boolean(t?.window.windowOpen);
    useEffect(() => load(), [load]);
    useEffect(() => pollWhileVisible(load, live ? 5_000 : 15_000), [load, live]);
    useEffect(() => {
        const el = scroller.current;
        if (el && atBottom.current) el.scrollTop = el.scrollHeight;
    }, [t?.messages.length, t?.drafts.length, t?.notes?.length]);
    // the message box below grows once templates load, which would hide the newest message
    useEffect(() => {
        const el = scroller.current;
        if (!el) return;
        const stick = new ResizeObserver(() => {
            if (atBottom.current) el.scrollTop = el.scrollHeight;
        });
        stick.observe(el);
        return () => stick.disconnect();
    }, []);
    // from the alert e-mail's "Take over" link
    useEffect(() => {
        if (takeOver && t && !t.hold) setPausing(true);
    }, [takeOver, t]);

    const changed = () => {
        atBottom.current = true;
        load();
        onChanged();
    };
    const name = t?.lead ? [t.lead.first_name, t.lead.last_name].filter(Boolean).join(" ") : "";
    const state = t ? composerState({ optedOut: t.opted_out, windowOpen: t.window.windowOpen, aiMode: t.ai.mode, held: Boolean(t.hold) }) : null;
    const details = [name ? contact : "", t?.lead?.company, t?.lead?.job_title, t?.lead?.email].filter(Boolean).join(" · ");

    return (
        <div className="flex min-h-0 min-w-0 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3" style={{ borderColor: "var(--line)" }}>
                <div className="flex min-w-0 items-center gap-3">
                    <button type="button" className="-ml-1 rounded p-1 text-fg-3 lg:hidden" onClick={onBack} aria-label="All chats">
                        <ArrowLeft size={18} />
                    </button>
                    <Avatar name={name || null} />
                    <div className="min-w-0">
                        <p className="truncate text-[14.5px] font-semibold text-fg">{name || contact}</p>
                        <p className="truncate text-[12px] text-fg-3">{details || (t ? "Not in your leads" : "")}</p>
                    </div>
                </div>
                {t && !t.opted_out && (
                    <div className="flex shrink-0 items-center gap-3">
                        <span className="text-[12.5px] text-fg-3">{whoReplies(t)}</span>
                        {t.hold ? (
                            <ResumeButton contact={contact} aiOn={t.ai.mode !== "off"} onDone={changed} />
                        ) : (
                            <Button size="sm" variant="secondary" onClick={() => setPausing(true)}>
                                {t.ai.mode === "off" ? "Pause campaign" : "Take over"}
                            </Button>
                        )}
                    </div>
                )}
            </div>
            {t && <ChatBar contact={contact} inbox={inbox} replyTag={t.reply_tag.tag || t.stats.inbound > 0 ? t.reply_tag : null} assignedTo={t.assigned_to} labels={t.labels ?? []} optIn={t.opted_out ? null : t.opt_in} clickedAt={t.clicked_at} onChanged={changed} />}
            {t?.hold && (
                <p className="border-b px-4 py-2 text-[12px] text-fg-3" style={{ borderColor: "var(--line)" }}>
                    {t.ai.mode === "off" ? "Campaign messages are paused for this person" : "The AI and campaign messages are paused for this person"}
                    {t.hold.until ? ` until ${whenText(t.hold.until)}` : " until you turn them back on"}.
                    {t.hold.created_by_email ? ` Set by ${t.hold.created_by_email}.` : ""}
                    {t.hold.reason ? ` Note: ${t.hold.reason}` : ""}
                </p>
            )}
            {t?.lead?.whatsapp_status === "not_on_whatsapp" && (
                <p className="border-b px-4 py-2 text-[12px] text-danger" style={{ borderColor: "var(--line)" }}>
                    This number looks like it isn't on WhatsApp, so campaigns skip it.
                </p>
            )}
            {error && <p className="border-b px-4 py-2 text-[12px] text-danger" style={{ borderColor: "var(--line)" }}>Couldn't load this chat: {error}</p>}

            <div
                ref={scroller}
                onScroll={(e) => {
                    const el = e.currentTarget;
                    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                }}
                className="sp-scroll min-h-0 flex-1 overflow-y-auto bg-canvas px-4 py-4 sm:px-6"
            >
                {t === null ? (
                    <div className="space-y-3 animate-pulse" aria-busy="true" aria-label="Loading messages">
                        <div className="h-12 w-2/3 rounded-lg bg-tint/[0.06]" />
                        <div className="ml-auto h-10 w-1/2 rounded-lg bg-tint/[0.08]" />
                        <div className="h-14 w-3/5 rounded-lg bg-tint/[0.06]" />
                    </div>
                ) : (
                    t.messages.map((m, i) => {
                        const prev = t.messages[i - 1];
                        const newDay = !prev || dayOf(prev.sent_at) !== dayOf(m.sent_at);
                        const sender = senderLabel(m);
                        // the team's notes sit among the messages, where they were written
                        const before = (t.notes ?? []).filter((n) => n.created_at <= m.sent_at && (!prev || n.created_at > prev.sent_at));
                        return (
                            <Fragment key={m.id}>
                                {before.map((n) => (
                                    <NoteBubble key={n.id} note={n} onDeleted={changed} />
                                ))}
                                {newDay && <p className={cx("pb-3 text-center text-[11.5px] text-fg-3", i > 0 && "pt-4")}>{dayOf(m.sent_at)}</p>}
                                <Bubble m={m} sender={newDay || !prev || senderLabel(prev) !== sender ? sender : null} />
                            </Fragment>
                        );
                    })
                )}
                {t &&
                    (t.notes ?? [])
                        .filter((n) => !t.messages.length || n.created_at > t.messages[t.messages.length - 1].sent_at)
                        .map((n) => <NoteBubble key={n.id} note={n} onDeleted={changed} />)}
            </div>

            {t && t.drafts.length > 0 && !t.opted_out && <DraftCard key={t.drafts[0].id} draft={t.drafts[0]} onDone={changed} />}
            {t && inbox.ready && <NoteBox contact={contact} onSaved={changed} />}
            {t && state && (
                <div className="border-t px-4 py-3" style={{ borderColor: "var(--line)" }}>
                    {state === "opted_out" ? (
                        <p className="text-[13px] text-fg-3">This person asked not to get WhatsApp messages, so nothing can be sent to them.</p>
                    ) : state === "template" ? (
                        <TemplateComposer contact={contact} lead={t.lead} onSent={changed} />
                    ) : (
                        <TextComposer
                            contact={contact}
                            inbox={inbox}
                            firstName={t.lead?.first_name ?? ""}
                            onInboxChanged={onChanged}
                            takesOver={state === "type_takes_over"}
                            openUntil={t.window.windowExpiresAt}
                            remaining={t.window.remainingMs}
                            onSent={changed}
                        />
                    )}
                </div>
            )}
            {pausing && (
                <PauseDialog
                    contact={contact}
                    aiOn={t?.ai.mode !== "off"}
                    onClose={() => setPausing(false)}
                    onDone={() => {
                        setPausing(false);
                        changed();
                    }}
                />
            )}
        </div>
    );
}

/** Who is answering this customer right now, in a few words. */
function whoReplies(t: Thread) {
    if (t.hold) return "Your team is replying";
    if (t.ai.mode === "auto") return "AI is replying";
    if (t.ai.mode === "approval") return "AI suggests, you send";
    return "";
}

function ResumeButton({ contact, aiOn, onDone }: { contact: string; aiOn: boolean; onDone: () => void }) {
    const [busy, setBusy] = useState(false);
    return (
        <Button
            size="sm"
            variant="secondary"
            loading={busy}
            onClick={async () => {
                setBusy(true);
                try {
                    await api(`/api/whatsapp/holds?contact=${encodeURIComponent(contact)}`, { method: "DELETE" });
                    toast(aiOn ? "Handed back to the AI" : "Campaign messages turned back on");
                    onDone();
                } catch (e: any) {
                    toast("Couldn't do that", { description: e.message, tone: "error" });
                } finally {
                    setBusy(false);
                }
            }}
        >
            {aiOn ? "Give back to AI" : "Resume campaign"}
        </Button>
    );
}

const PAUSE_DAYS = [1, 3, 7, 14, 30];

/** Take over a chat: the AI and campaign steps stay quiet for that many days, or until someone resumes. */
function PauseDialog({ contact, aiOn, onClose, onDone }: { contact: string; aiOn: boolean; onClose: () => void; onDone: () => void }) {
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
            toast(forever ? "Paused until you turn it back on" : `Paused for ${chosen} day${chosen === 1 ? "" : "s"}`);
            onDone();
        } catch (e: any) {
            toast("Couldn't pause", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    return (
        <Modal
            open
            onClose={onClose}
            width={460}
            title={aiOn ? "Reply to this person yourself" : "Pause campaign messages"}
            description={aiOn ? "The AI and campaign messages stop for this person. Their messages still arrive here." : "Campaign messages stop for this person. Their messages still arrive here."}
            footer={
                <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="ghost" loading={busy === "forever"} disabled={!!busy} onClick={() => save(true)}>
                        Until I turn it back on
                    </Button>
                    <Button size="sm" variant="primary" loading={busy === "days"} disabled={!!busy || !validDays} onClick={() => save(false)}>
                        Pause {validDays ? `for ${chosen} day${chosen === 1 ? "" : "s"}` : ""}
                    </Button>
                </div>
            }
        >
            <div className="space-y-4">
                <div>
                    <p className="sp-label">For how long</p>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="sp-tabs">
                            {PAUSE_DAYS.map((d) => (
                                <button
                                    key={d}
                                    type="button"
                                    className="sp-tab"
                                    data-active={!custom && days === d}
                                    onClick={() => {
                                        setDays(d);
                                        setCustom("");
                                    }}
                                >
                                    {d}d
                                </button>
                            ))}
                        </div>
                        <Input className="!w-[120px]" inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="Other days" aria-label="Other number of days" />
                    </div>
                    {custom && !validDays && <p className="mt-1 text-[12px] text-danger">Enter 1 to 365 days.</p>}
                </div>
                <Field label="Note for your team (optional)">
                    <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="For example: speaking by phone" />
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
            toast(action === "send" ? "Reply sent" : "Suggestion removed");
            onDone();
        } catch (e: any) {
            toast(action === "send" ? "Not sent" : "Couldn't remove it", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    const scheduled = draft.status === "scheduled";
    return (
        <div className="border-t px-4 py-3" style={{ borderColor: "var(--line)" }}>
            <p className="mb-2 text-[12px] font-medium text-fg-2">
                {scheduled ? `The AI will send this ${whenText(draft.send_at ?? draft.created_at)}` : "Suggested reply from the AI. Change anything, then send."}
                {draft.trigger_name ? <span className="font-normal text-fg-3"> ({draft.trigger_name})</span> : null}
            </p>
            <Textarea rows={3} className="!min-h-0" value={text} maxLength={4096} onChange={(e) => setText(e.target.value)} aria-label="Suggested reply" />
            <div className="mt-2 flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="ghost" loading={busy === "dismiss"} disabled={!!busy} onClick={() => act("dismiss")}>
                    {scheduled ? "Don't send" : "Remove"}
                </Button>
                <Button size="sm" variant="primary" loading={busy === "send"} disabled={!!busy || !text.trim()} onClick={() => act("send")}>
                    {scheduled ? "Send now" : "Send suggestion"}
                </Button>
            </div>
        </div>
    );
}

/** Who wrote an outgoing message. The customer's own messages need no label. */
function senderLabel(m: Message): string {
    if (m.direction === "inbound") return "";
    const person = m.by ? m.by.split("@")[0] : "";
    if (m.ai) return person ? `AI, sent by ${person}` : "AI";
    if (m.campaign_id) return "Campaign";
    return person || "Sent";
}

function Bubble({ m, sender }: { m: Message; sender: string | null }) {
    const out = m.direction === "outbound";
    const read = m.status === "read" || m.status === "replied";
    const Tick = read || m.status === "delivered" ? CheckCheck : Check;
    return (
        <div className={cx("mb-1.5 flex flex-col", out ? "items-end" : "items-start")}>
            {sender && <p className="mb-0.5 mt-1.5 text-[11px] text-fg-3">{sender}</p>}
            <div
                className={cx("max-w-[85%] rounded-lg px-3 py-1.5 text-[13.5px] leading-relaxed text-fg sm:max-w-[72%]", !out && "border bg-surface")}
                style={out ? { background: "rgb(var(--success) / 0.14)" } : { borderColor: "var(--line)" }}
            >
                {m.file && <FileView file={m.file} />}
                <span className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.body || (m.file ? "" : "(no text)")}</span>
                <span className="float-right ml-3 mt-1.5 inline-flex items-center gap-1 text-[10.5px] leading-none text-fg-3">
                    {timeOf(m.sent_at)}
                    {out && m.status !== "failed" && <Tick size={13} aria-label={read ? "Read" : m.status === "delivered" ? "Delivered" : "Sent"} style={{ color: read ? "#3B82F6" : undefined }} />}
                </span>
            </div>
            {out && m.status === "failed" && (
                <p className="mt-0.5 max-w-[85%] text-right text-[11.5px] text-danger sm:max-w-[72%]" title={m.failure?.guidance}>
                    Not delivered. {m.failure ? `${m.failure.reason.replace(/^Not delivered:\s*/i, "")} ${m.failure.guidance}` : m.error}
                </p>
            )}
        </div>
    );
}

/** A note for teammates, kept out of the customer's sight. */
function NoteBox({ contact, onSaved }: { contact: string; onSaved: () => void }) {
    const [open, setOpen] = useState(false);
    const [body, setBody] = useState("");
    const [busy, setBusy] = useState(false);
    const save = async () => {
        if (!body.trim()) return;
        setBusy(true);
        try {
            await inboxAction({ action: "note", contact, body: body.trim() });
            setBody("");
            setOpen(false);
            onSaved();
        } catch (e: any) {
            toast("Couldn't save the note", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };
    if (!open)
        return (
            <div className="border-t px-4 py-1.5 text-right" style={{ borderColor: "var(--line)" }}>
                <button type="button" className="text-[12px] text-fg-3 hover:text-fg" onClick={() => setOpen(true)}>
                    Add a team note
                </button>
            </div>
        );
    return (
        <div className="border-t bg-amber-500/[0.06] px-4 py-2.5" style={{ borderColor: "var(--line)" }}>
            <Textarea autoFocus rows={2} className="!min-h-0" value={body} maxLength={2000} placeholder="Only your team sees this" aria-label="Team note" onChange={(e) => setBody(e.target.value)} />
            <div className="mt-2 flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                    Cancel
                </Button>
                <Button size="sm" variant="primary" loading={busy} disabled={!body.trim()} onClick={save}>
                    Save note
                </Button>
            </div>
        </div>
    );
}

type Attached = { path: string; mime: string; filename: string; kind: string };

function TextComposer({ contact, inbox, firstName, takesOver, openUntil, remaining, onSent, onInboxChanged }: { contact: string; inbox: Inbox; firstName: string; takesOver: boolean; openUntil: string | null; remaining: number; onSent: () => void; onInboxChanged: () => void }) {
    const [text, setText] = useState("");
    const [file, setFile] = useState<Attached | null>(null);
    const [busy, setBusy] = useState<"ai" | "polish" | "send" | null>(null);
    // what was typed before the AI rewrote it, so it can be put back
    const [before, setBefore] = useState<{ typed: string; polished: string } | null>(null);
    const box = useRef<HTMLTextAreaElement>(null);
    // the box grows with the message, up to a few lines
    useEffect(() => {
        const el = box.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${Math.min(el.scrollHeight + 2, 140)}px`;
    }, [text]);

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
    const polish = async () => {
        const typed = text;
        if (!typed.trim() || busy) return;
        setBusy("polish");
        try {
            const j = await api<{ text: string }>("/api/whatsapp/polish", { method: "POST", body: JSON.stringify({ to: contact, text: typed.trim() }) });
            // typed over while the AI was working: their newer words stay
            setText((now) => (now === typed ? j.text : now));
            setBefore({ typed, polished: j.text });
        } catch (e: any) {
            toast("Not polished", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    const send = async () => {
        if ((!text.trim() && !file) || busy) return;
        setBusy("send");
        try {
            // with a file, the typed words go along as its caption (audio can't carry one, so they follow it)
            const caption = file && file.kind !== "audio" && text.trim().length <= 1024 ? text.trim() : "";
            const over = takesOver ? { takeOver: true } : {};
            if (file) {
                await api("/api/whatsapp/send", { method: "POST", body: JSON.stringify({ to: contact, media: { path: file.path, mime: file.mime, filename: file.filename, ...(caption ? { caption } : {}) }, ...over }) });
                setFile(null);
            }
            if (text.trim() && !caption) await api("/api/whatsapp/send", { method: "POST", body: JSON.stringify({ to: contact, text: text.trim(), ...over }) });
            setText("");
            onSent();
        } catch (e: any) {
            toast("Not sent", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    return (
        <div>
            {file && (
                <p className="mb-2 flex items-center gap-2 rounded-lg bg-tint/[0.05] px-3 py-1.5 text-[12.5px] text-fg">
                    <span className="min-w-0 flex-1 truncate">Ready to send: {file.filename}</span>
                    <button type="button" className="text-fg-3 underline hover:text-fg" onClick={() => setFile(null)}>
                        Remove
                    </button>
                </p>
            )}
            <div className="flex items-end gap-2">
                <AttachButton disabled={!!busy} onReady={setFile} />
                {inbox.ready && <SavedReplies saved={inbox.saved} current={text} firstName={firstName} onPick={setText} onChanged={onInboxChanged} />}
                <textarea
                    ref={box}
                    rows={1}
                    value={text}
                    maxLength={4096}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                        // Enter sends, Shift+Enter starts a new line; not while an input method is composing a word
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            void send();
                        }
                    }}
                    placeholder={file ? "Add a few words (optional)" : "Type a message"}
                    aria-label="Message"
                    className="sp-input !min-h-[36px] min-w-0 flex-1 !resize-none !py-[7px]"
                />
                {text.trim() && (
                    <Button variant="secondary" icon={Wand2} loading={busy === "polish"} disabled={!!busy} onClick={polish} title="Let the AI tidy up what you typed" aria-label="Polish">
                        <span className="hidden sm:inline">Polish</span>
                    </Button>
                )}
                <Button variant="secondary" icon={AiMark} loading={busy === "ai"} disabled={!!busy} onClick={draft} title="Let the AI write a reply you can change">
                    <span className="hidden sm:inline">Write with AI</span>
                </Button>
                <Button variant="primary" icon={Send} loading={busy === "send"} disabled={!!busy || (!text.trim() && !file)} onClick={send}>
                    Send
                </Button>
            </div>
            <p className="mt-1.5 text-[11.5px] text-fg-3">
                {before && text === before.polished && (
                    <>
                        Polished.{" "}
                        <button type="button" className="underline hover:text-fg" onClick={() => { setText(before.typed); setBefore(null); }}>
                            Undo
                        </button>{" "}
                    </>
                )}
                {takesOver ? "Sending a message pauses the AI for this person for 24 hours. " : ""}
                {openUntil ? `You can type until ${whenText(openUntil)} (${hoursLeft(remaining)} left).` : ""}
            </p>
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
            setPicked("");
            onSent();
        } catch (e: any) {
            toast("Not sent", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };

    const why = (
        <p className="mb-2 text-[12px] text-fg-3">
            It's been more than 24 hours since their last message, so WhatsApp only allows a saved message (a template). When they reply, you can type again.
        </p>
    );
    if (templates === null) return <p className="text-[12.5px] text-fg-3">Loading your saved messages…</p>;
    if (!templates.length)
        return (
            <div>
                {why}
                <Button size="sm" variant="secondary" href="/dashboard/whatsapp/settings#templates">
                    Create a template
                </Button>
            </div>
        );
    return (
        <div className="sp-scroll max-h-[45dvh] space-y-2 overflow-y-auto">
            {why}
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <div className="min-w-0 flex-1">
                    <Select
                        value={picked}
                        onChange={(e) => setPicked(e.target.value)}
                        options={[{ value: "", label: "Choose a saved message" }, ...templates.map((x) => ({ value: templateKey(x), label: templateLabel(x, templates) }))]}
                    />
                </div>
                <Button variant="primary" icon={Send} loading={busy} disabled={!tpl || busy || missing} onClick={send}>
                    Send
                </Button>
            </div>
            {slots.map((s, i) => (
                <Input
                    key={s.key}
                    type={s.kind === "expiry" ? "datetime-local" : "text"}
                    value={params[i] ?? ""}
                    onChange={(e) => setParams(slots.map((_, j) => (j === i ? e.target.value : (params[j] ?? ""))))}
                    placeholder={`Fill in ${s.label}${s.optional ? " (optional)" : ""}`}
                    aria-label={`Fill in ${s.label}`}
                />
            ))}
            {preview && <p className="whitespace-pre-wrap rounded-lg bg-tint/[0.05] px-3 py-2 text-[12.5px] text-fg">{preview}</p>}
        </div>
    );
}
