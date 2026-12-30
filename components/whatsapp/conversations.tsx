"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pollWhileVisible } from "@/lib/platform/poll-while-visible";
import { ArrowLeft, Check, CheckCheck, PanelRight, RefreshCw, Send, Wand2 } from "lucide-react";
import { Button, Callout, Field, Input, Modal, Select, Textarea, cx, toast } from "@/components/saas/ui";
import { rowSlots, type RawMetaComponent } from "@/lib/whatsapp/meta-template";
import { fillVariables } from "@/lib/whatsapp/template-rules";
import { composerState } from "@/lib/whatsapp/chat";
import { AttachButton, ChatBar, FileView, NoteBubble, SavedReplies, inboxAction, type ChatFile, type ChatNote, type Inbox, type OptInInfo } from "@/components/whatsapp/chat-extras";
import { type OpenChatTag } from "@/components/whatsapp/reply-tag";
import { ChatList, type ChatListData } from "@/components/whatsapp/chat-list";
import { ChatDetails } from "@/components/whatsapp/chat-details";
import { Avatar, dayOf, hoursLeft, timeOf } from "@/components/whatsapp/chat-format";
import { NO_FILTERS, readFilters, writeFilters, type ChatFilters } from "@/lib/whatsapp/chat-list";
import type { ChatCampaign } from "@/lib/whatsapp/chat-list-data";
import { AiMark } from '@/components/platform/ai-mark';

/**
 * WhatsApp chats, laid out like a messaging app: the list on the left, the open chat on the right.
 * For 24 hours after a customer's message there is a box to type in (with an AI suggestion on request);
 * after that Meta only allows an approved template. Sending while the AI is answering takes the chat over.
 */
const ACCENT = "#10B981";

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
type Draft = { id: string; body: string; status: "pending" | "scheduled"; send_at: string | null; trigger_name: string | null; created_at: string; /** an approved template: sent as it is */ template?: boolean; followup?: boolean };
type Thread = {
    contact: string;
    lead: { id: string; first_name: string | null; last_name: string | null; company: string | null; job_title: string | null; email: string | null; phone: string | null; whatsapp_status: string | null } | null;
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
    campaigns: ChatCampaign[];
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

/** "today at 18:52", "tomorrow at 09:00" or "26 Dec at 12:52". */
function whenText(iso: string) {
    const d = new Date(iso);
    const tomorrow = new Date(Date.now() + 86400_000).toDateString() === d.toDateString();
    const day = d.toDateString() === new Date().toDateString() ? "today" : tomorrow ? "tomorrow" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    return `${day} at ${timeOf(iso)}`;
}
/** How many chats the list asks for at a time. */
const PAGE_OF_CHATS = 100;
const DETAILS_KEY = "wa-chat-details";

export function WhatsAppConversations() {
    const [data, setData] = useState<ChatListData | null>(null);
    const [filters, setFilters] = useState<ChatFilters>(NO_FILTERS);
    const [search, setSearch] = useState("");
    const [limit, setLimit] = useState(PAGE_OF_CHATS);
    /** the address has been read, so the list can be asked for */
    const [ready, setReady] = useState(false);
    /** which request the list on screen answers */
    const [answered, setAnswered] = useState("");
    const [active, setActive] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [inbox, setInbox] = useState<Inbox>(NO_INBOX);
    const [details, setDetails] = useState(false);
    // the alert e-mail's link: ?contact=+91… opens that chat, &take_over=1 opens "Take over" on it
    const [takeOver, setTakeOver] = useState(false);
    const asked = useRef(0);

    const loadInbox = useCallback(() => {
        api<Inbox>("/api/whatsapp/inbox")
            .then(setInbox)
            .catch(() => undefined);
    }, []);
    useEffect(() => loadInbox(), [loadInbox]);

    // search, filters and sorting are kept in the address, so a refresh of the page keeps them
    useEffect(() => {
        const sp = new URLSearchParams(window.location.search);
        const from = readFilters(sp);
        setFilters(from);
        setSearch(from.q);
        const c = sp.get("contact");
        if (c) {
            setActive(c.trim());
            setTakeOver(sp.get("take_over") === "1");
        }
        setDetails(localStorage.getItem(DETAILS_KEY) === "1");
        setReady(true);
    }, []);

    const change = useCallback((patch: Partial<ChatFilters>) => {
        setFilters((f) => ({ ...f, ...patch }));
        setLimit(PAGE_OF_CHATS);
    }, []);
    useEffect(() => {
        const q = search.trim();
        if (!ready || q === filters.q) return;
        const t = setTimeout(() => change({ q }), 300);
        return () => clearTimeout(t);
    }, [ready, search, filters.q, change]);
    const clear = () => {
        setSearch("");
        change(NO_FILTERS);
    };

    const request = useMemo(() => {
        const sp = writeFilters(filters);
        sp.set("limit", String(limit));
        return sp.toString();
    }, [filters, limit]);
    const loadList = useCallback(() => {
        const mine = ++asked.current;
        api<ChatListData>(`/api/whatsapp/conversations?${request}`)
            .then((d) => {
                // a slower answer to an earlier search must not replace a newer one
                if (mine !== asked.current) return;
                setData(d);
                setAnswered(request);
                setError(null);
            })
            .catch((e: Error) => {
                if (mine !== asked.current) return;
                setAnswered(request);
                setError(e.message);
            });
    }, [request]);

    useEffect(() => {
        if (!ready) return;
        loadList();
        return pollWhileVisible(loadList, 15_000);
    }, [ready, loadList]);

    const changedInbox = () => {
        loadInbox();
        loadList();
    };

    useEffect(() => {
        if (!ready) return;
        const url = new URL(window.location.href);
        writeFilters(filters, url.searchParams);
        history.replaceState(null, "", url.toString());
    }, [ready, filters]);

    const open = useCallback((c: string | null) => {
        setActive(c);
        setTakeOver(false);
        const url = new URL(window.location.href);
        url.searchParams.delete("take_over");
        if (c) url.searchParams.set("contact", c);
        else url.searchParams.delete("contact");
        history.replaceState(null, "", url.toString());
    }, []);

    const showDetails = (on: boolean) => {
        setDetails(on);
        localStorage.setItem(DETAILS_KEY, on ? "1" : "0");
    };

    useEffect(() => {
        if (!active && data?.conversations.length && window.matchMedia("(min-width: 1024px)").matches) setActive(data.conversations[0].contact);
    }, [data, active]);

    return (
        <div className="mx-auto w-full max-w-[1440px] space-y-3 sp-rise" data-guide="wa-conversations">
            <div className="flex items-center justify-between gap-4">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
                    <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-fg">Conversations</h1>
                    <p className="text-[12.5px] text-fg-3">You can type a reply for 24 hours after a customer's message.</p>
                </div>
                <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadList}>
                    Refresh
                </Button>
            </div>
            {error && <Callout tone="red" title="Couldn't load your chats">{error}</Callout>}
            <div className="grid h-[calc(100dvh-196px)] min-h-[420px] grid-rows-[minmax(0,1fr)] overflow-hidden border-y lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)]" style={{ borderColor: "var(--line)" }}>
                <div className={cx("min-h-0 min-w-0 overflow-hidden flex-col lg:flex lg:border-r", active ? "hidden" : "flex")} style={{ borderColor: "var(--line)" }}>
                    <ChatList
                        data={data}
                        loading={!ready || answered !== request}
                        failed={Boolean(error)}
                        search={search}
                        onSearch={setSearch}
                        filters={filters}
                        onFilters={change}
                        onClear={clear}
                        inbox={inbox}
                        active={active}
                        onOpen={open}
                        onMore={() => setLimit((n) => n + PAGE_OF_CHATS)}
                    />
                </div>
                {active ? (
                    <ThreadView key={active} contact={active} takeOver={takeOver} inbox={inbox} details={details} onDetails={showDetails} onBack={() => open(null)} onChanged={changedInbox} />
                ) : (
                    <div className="hidden items-center justify-center lg:flex">
                        <p className="text-[13px] text-fg-3">Pick a chat on the left to read it and reply.</p>
                    </div>
                )}
            </div>
        </div>
    );
}

function ThreadView({ contact, takeOver, inbox, details, onDetails, onBack, onChanged }: { contact: string; takeOver?: boolean; inbox: Inbox; details: boolean; onDetails: (on: boolean) => void; onBack: () => void; onChanged: () => void }) {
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
    const about = [name ? contact : "", t?.lead?.company, t?.lead?.job_title, t?.lead?.email].filter(Boolean).join(" · ");

    return (
        <div className="relative flex min-h-0 min-w-0">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3" style={{ borderColor: "var(--line)" }}>
                <div className="flex min-w-0 items-center gap-3">
                    <button type="button" className="-ml-1 rounded p-1 text-fg-3 lg:hidden" onClick={onBack} aria-label="All chats">
                        <ArrowLeft size={18} />
                    </button>
                    <Avatar name={name || null} />
                    <div className="min-w-0">
                        <p className="truncate text-[14.5px] font-semibold text-fg">{name || contact}</p>
                        <p className="truncate text-[12px] text-fg-3">{about || (t ? "Not in your leads" : "")}</p>
                    </div>
                </div>
                {t && (
                    <div className="flex shrink-0 items-center gap-3">
                        {!t.opted_out && (
                            <>
                                <span className="text-[12.5px] text-fg-3">{whoReplies(t)}</span>
                                {t.hold ? (
                                    <ResumeButton contact={contact} aiOn={t.ai.mode !== "off"} onDone={changed} />
                                ) : (
                                    <Button size="sm" variant="secondary" onClick={() => setPausing(true)}>
                                        {t.ai.mode === "off" ? "Pause campaign" : "Take over"}
                                    </Button>
                                )}
                            </>
                        )}
                        <Button size="sm" variant={details ? "secondary" : "ghost"} icon={PanelRight} aria-pressed={details} onClick={() => onDetails(!details)}>
                            Details
                        </Button>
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

            {t && t.drafts.length > 0 && !t.opted_out && <DraftCard key={t.drafts[0].id} draft={t.drafts[0]} approval={t.ai?.mode === "approval"} onDone={changed} />}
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
        {details && t && <ChatDetails person={t} inbox={inbox} onClose={() => onDetails(false)} />}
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
function DraftCard({ draft, approval, onDone }: { draft: Draft; approval: boolean; onDone: () => void }) {
    const [text, setText] = useState(draft.body);
    const [busy, setBusy] = useState<"send" | "dismiss" | null>(null);
    const act = async (action: "send" | "dismiss") => {
        setBusy(action);
        try {
            await api("/api/whatsapp/drafts", { method: "POST", body: JSON.stringify({ id: draft.id, action, ...(action === "send" && !draft.template ? { text: text.trim() } : {}) }) });
            toast(action === "send" ? "Reply sent" : "Suggestion removed");
            onDone();
        } catch (e: any) {
            toast(action === "send" ? "Not sent" : "Couldn't remove it", { description: e.message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    const scheduled = draft.status === "scheduled";
    const due = whenText(draft.send_at ?? draft.created_at);
    const title = draft.followup
        ? scheduled
            ? `Follow-up due ${due}. ${approval ? "It will wait for your OK then." : "It goes by itself unless they write first."}`
            : "A follow-up is ready. Check it, then send."
        : scheduled
          ? `${draft.template ? "This template goes" : "The AI will send this"} ${due}`
          : draft.template
            ? "A template from your rule, waiting for your OK."
            : "Suggested reply from the AI. Change anything, then send.";
    return (
        <div className="border-t px-4 py-3" style={{ borderColor: "var(--line)" }}>
            <p className="mb-2 text-[12px] font-medium text-fg-2">
                {title}
                {draft.trigger_name ? <span className="font-normal text-fg-3"> ({draft.trigger_name})</span> : null}
            </p>
            {draft.template ? (
                <p className="whitespace-pre-wrap break-words rounded-lg bg-emerald-500/10 px-3 py-2 text-[13px] text-fg">{draft.body}</p>
            ) : (
                <Textarea rows={3} className="!min-h-0" value={text} maxLength={4096} onChange={(e) => setText(e.target.value)} aria-label="Suggested reply" />
            )}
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
            <div className="flex flex-wrap items-end gap-2">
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
                    className="sp-input !min-h-[36px] min-w-[160px] flex-1 !resize-none !py-[7px]"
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
