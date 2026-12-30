"use client";

import { useState } from "react";
import { ArrowDownUp, Clock3, Search, SlidersHorizontal, X } from "lucide-react";
import { Button, Input, Select, cx } from "@/components/saas/ui";
import { Avatar, dayOf, hoursLeft, timeOf } from "@/components/whatsapp/chat-format";
import { ReplyTagBadge } from "@/components/whatsapp/reply-tag";
import type { Inbox } from "@/components/whatsapp/chat-extras";
import { NO_FILTERS, SORTS, SORT_LABEL, VIEWS, filterCount, isFiltered, type ChatCounts, type ChatFilters, type View } from "@/lib/whatsapp/chat-list";
import { REPLY_TAGS, TAG_LABEL, type ChatTag, type ReplyTag } from "@/lib/whatsapp/reply-tags";

/** The left side of Conversations: search, quick tabs, filters, sorting and the chats themselves. */

export type ListChat = {
    contact: string;
    name: string | null;
    last_body: string | null;
    last_at: string;
    last_direction: "inbound" | "outbound";
    unanswered: number;
    window_expires_at: string | null;
    /** which of the workspace's numbers this chat is on, when it has several */
    number: string | null;
    /** a person has taken over: the AI and campaign steps are paused */
    paused: boolean;
    /** AI replies waiting for approval */
    drafts: number;
    assigned_to: string | null;
    assigned_email: string | null;
    labels: string[];
    /** what their replies say, or what a teammate chose */
    tag: ReplyTag | null;
    tag_by: ChatTag["by"];
    /** why a search found it, when the number and name don't show it */
    match: { kind: "lead" | "message"; text: string } | null;
};

export type ChatListData = {
    conversations: ListChat[];
    total: number;
    all: number;
    counts: ChatCounts;
    options: { campaigns: { id: string; name: string }[]; numbers: { id: string; label: string }[] };
    partial: boolean;
};

const VIEW_LABEL: Record<View, string> = { all: "All", waiting: "Waiting", interested: "Interested" };
const SMALL = "!min-h-[30px] !py-1 !text-[12px]";
/** Under this long, the time left on a chat is shown as running out. */
const CLOSING_SOON = 3 * 3600_000;
const line = { borderColor: "var(--line)" };

export function ChatList({
    data,
    loading,
    failed,
    search,
    onSearch,
    filters,
    onFilters,
    onClear,
    inbox,
    active,
    onOpen,
    onMore,
}: {
    data: ChatListData | null;
    /** a changed search or filter hasn't answered yet */
    loading: boolean;
    failed: boolean;
    search: string;
    onSearch: (q: string) => void;
    filters: ChatFilters;
    onFilters: (patch: Partial<ChatFilters>) => void;
    onClear: () => void;
    inbox: Inbox;
    active: string | null;
    onOpen: (contact: string) => void;
    onMore: () => void;
}) {
    const [panel, setPanel] = useState(false);
    const set = filterCount(filters);
    const changed = isFiltered(filters) || Boolean(search) || filters.sort !== NO_FILTERS.sort;
    const count = (k: ReplyTag | "none") => data?.counts.tags[k] ?? 0;

    // only the tags some chat has, with how many; the picked one stays listed when its last chat changes
    const tagOptions = [
        { value: "all", label: "Any reply tag" },
        ...REPLY_TAGS.filter((t) => count(t) > 0 || filters.tag === t).map((t) => ({ value: t, label: `${TAG_LABEL[t]} (${count(t)})` })),
        { value: "none", label: `No tag (${count("none")})` },
    ];
    // a picked campaign or label stays listed even when nothing has it any more
    const keep = (list: { value: string; label: string }[], value: string, label: string) => (value && !list.some((o) => o.value === value) ? [...list, { value, label }] : list);
    const campaignOptions = keep([{ value: "", label: "Any campaign" }, ...(data?.options.campaigns ?? []).map((c) => ({ value: c.id, label: c.name }))], filters.campaign, "Picked campaign");
    const labelOptions = keep([{ value: "", label: "Any label" }, ...inbox.labels.map((l) => ({ value: l, label: l }))], filters.label, filters.label);
    const assignedOptions = keep(
        [{ value: "", label: "Anyone" }, { value: "mine", label: "Assigned to me" }, { value: "none", label: "Not assigned" }, ...inbox.members.filter((m) => m.id !== inbox.me).map((m) => ({ value: m.id, label: m.name }))],
        filters.assigned,
        "Picked teammate",
    );
    const numberOptions = keep([{ value: "", label: "All your numbers" }, ...(data?.options.numbers ?? []).map((n) => ({ value: n.id, label: n.label }))], filters.number, "Picked number");

    return (
        <>
            <div className="space-y-2 border-b p-3" style={line}>
                <div className="relative">
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
                    <Input value={search} maxLength={80} onChange={(e) => onSearch(e.target.value)} placeholder="Search name, number or message" aria-label="Search chats by name, number, company, e-mail or message" className="!pl-8 !pr-8" />
                    {search && (
                        <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-fg-3 hover:text-fg" onClick={() => onSearch("")} aria-label="Clear the search">
                            <X size={13} />
                        </button>
                    )}
                </div>
                <div className="flex gap-1" role="tablist" aria-label="Which chats to show">
                    {VIEWS.map((v) => (
                        <button
                            key={v}
                            type="button"
                            role="tab"
                            aria-selected={filters.view === v}
                            // "Interested" is itself a tag, so it takes the place of a picked one
                            onClick={() => onFilters(v === "interested" ? { view: v, tag: "all" } : { view: v })}
                            className={cx("flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-[12px] font-medium", filters.view === v ? "bg-tint/[0.1] text-fg" : "text-fg-3 hover:bg-tint/[0.05] hover:text-fg")}
                        >
                            {VIEW_LABEL[v]}
                            {data && <span className="text-[11px] tabular-nums text-fg-3">{data.counts.views[v]}</span>}
                        </button>
                    ))}
                </div>
                <div className="flex items-center gap-2">
                    <Button size="sm" variant={set ? "secondary" : "ghost"} icon={SlidersHorizontal} aria-expanded={panel} onClick={() => setPanel(!panel)}>
                        Filters{set ? ` (${set})` : ""}
                    </Button>
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <ArrowDownUp size={13} className="shrink-0 text-fg-3" aria-hidden />
                        <Select aria-label="Sort chats" className={SMALL} value={filters.sort} onChange={(e) => onFilters({ sort: e.target.value })} options={SORTS.map((s) => ({ value: s, label: SORT_LABEL[s] }))} />
                    </div>
                </div>
                {panel && (
                    <div className="grid min-w-0 grid-cols-2 gap-2 [&>*]:min-w-0">
                        <Select aria-label="Reply tag" className={SMALL} value={filters.tag} onChange={(e) => onFilters({ tag: e.target.value, ...(filters.view === "interested" ? { view: "all" as const } : {}) })} options={tagOptions} />
                        <Select aria-label="Campaign" className={SMALL} value={filters.campaign} onChange={(e) => onFilters({ campaign: e.target.value })} options={campaignOptions} />
                        <Select
                            aria-label="24-hour reply window"
                            className={SMALL}
                            value={filters.window}
                            onChange={(e) => onFilters({ window: e.target.value })}
                            options={[{ value: "", label: "Any window" }, { value: "open", label: "Window open" }, { value: "closed", label: "Window closed" }]}
                        />
                        <Select
                            aria-label="Suggested reply"
                            className={SMALL}
                            value={filters.drafts}
                            onChange={(e) => onFilters({ drafts: e.target.value })}
                            options={[{ value: "", label: "All replies" }, { value: "yes", label: "Suggestion waiting" }]}
                        />
                        {inbox.ready && <Select aria-label="Assigned person" className={SMALL} value={filters.assigned} onChange={(e) => onFilters({ assigned: e.target.value })} options={assignedOptions} />}
                        {inbox.ready && <Select aria-label="Label" className={SMALL} value={filters.label} onChange={(e) => onFilters({ label: e.target.value })} options={labelOptions} />}
                        {(numberOptions.length > 1 || filters.number) && <Select aria-label="Your WhatsApp number" className={SMALL} value={filters.number} onChange={(e) => onFilters({ number: e.target.value })} options={numberOptions} />}
                    </div>
                )}
                {changed && (
                    <div className="flex items-center justify-between text-[11.5px] text-fg-3">
                        <span aria-live="polite">{data && !loading ? `${data.total} of ${data.all} chat${data.all === 1 ? "" : "s"}` : "Looking…"}</span>
                        <button type="button" className="font-medium text-fg-2 underline underline-offset-2 hover:text-fg" onClick={onClear}>
                            Clear
                        </button>
                    </div>
                )}
            </div>
            <div className={cx("sp-scroll min-h-0 flex-1 overflow-y-auto", loading && data && "opacity-60")} aria-busy={loading}>
                {data === null ? (
                    failed ? null : (
                        <div className="animate-pulse" aria-label="Loading chats">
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
                    )
                ) : data.conversations.length === 0 ? (
                    <p className="px-4 py-10 text-center text-[13px] text-fg-3">{data.all === 0 ? "Messages you send and replies you get show here." : filters.q ? "No chat matches that search." : "No chat matches that filter."}</p>
                ) : (
                    <>
                        {data.conversations.map((c) => (
                            <Row key={c.contact} c={c} me={inbox.me} active={active === c.contact} onOpen={onOpen} />
                        ))}
                        {data.total > data.conversations.length && (
                            <div className="flex justify-center py-3">
                                <Button size="sm" variant="ghost" loading={loading} onClick={onMore}>
                                    Show more ({data.total - data.conversations.length} left)
                                </Button>
                            </div>
                        )}
                    </>
                )}
                {data?.partial && <p className="px-4 py-3 text-center text-[11.5px] text-fg-3">Only the most recent messages are included. Older chats show once 20270123_whatsapp_chat_list.sql has run in Supabase.</p>}
            </div>
        </>
    );
}

function Row({ c, me, active, onOpen }: { c: ListChat; me: string | null; active: boolean; onOpen: (contact: string) => void }) {
    const left = c.window_expires_at ? Date.parse(c.window_expires_at) - Date.now() : 0;
    const extra = [c.drafts ? "Suggested reply ready" : "", c.paused ? "Your team is replying" : "", c.assigned_email ? (c.assigned_to === me ? "Yours" : c.assigned_email.split("@")[0]) : "", ...c.labels, c.number ? `on ${c.number}` : ""].filter(Boolean).join(" · ");
    return (
        <button
            type="button"
            onClick={() => onOpen(c.contact)}
            aria-current={active}
            className={cx("flex w-full items-center gap-3 border-b px-3 py-3 text-left hover:bg-tint/[0.04]", active && "bg-tint/[0.07]")}
            style={line}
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
                {c.match && <span className="block truncate text-[11.5px] italic text-fg-2">{c.match.kind === "message" ? `Found: ${c.match.text}` : c.match.text}</span>}
                {(c.tag || left > 0 || extra) && (
                    <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
                        {c.tag && <ReplyTagBadge tag={c.tag} by={c.tag_by} />}
                        {left > 0 && (
                            <span className={cx("inline-flex shrink-0 items-center gap-1 text-[11px]", left < CLOSING_SOON ? "text-warning" : "text-fg-3")} title="Time left to type a reply">
                                <Clock3 size={10} aria-hidden /> {hoursLeft(left)} left
                            </span>
                        )}
                        <span className="min-w-0 truncate text-[11px] text-fg-3">{extra}</span>
                    </span>
                )}
            </span>
        </button>
    );
}
