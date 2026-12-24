"use client";

/**
 * Email and WhatsApp channel pages (Overview + Messages). Everything comes from the workspace's own
 * Supabase data (/api/channels/[channel] → table channel_messages); there is no demo data.
 * Sending for these channels comes after voice: until then the pages show the setup you can already
 * do (Settings) and empty states.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, BookOpen, Bot, Mail, CheckCircle2, Circle, Clock, Inbox, MailOpen, MessageSquare, RefreshCw, Reply, Search, Send, Settings2, TriangleAlert } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";

import { WhatsAppReplyBox } from "@/components/whatsapp/reply-box";
import { Badge, Button, Callout, Card, EmptyState, Input, Page, PageHeader, Select, StatCard, Tabs, fmtDate } from "@/components/saas/ui";

export type ChannelKey = "email" | "whatsapp";

type Msg = {
    id: string;
    direction: "outbound" | "inbound";
    status: string;
    contact: string | null;
    contact_name: string | null;
    sender: string | null;
    subject: string | null;
    body: string | null;
    thread_id: string | null;
    campaign_id: string | null;
    error: string | null;
    sent_at: string;
};
type Connection = { connected: boolean; accounts: { provider: string; label: string | null; paused?: boolean }[] };
type Overview = {
    configured: boolean;
    connection: Connection;
    totals: { sent: number; delivered: number; opened: number; replied: number; bounced: number; unsubscribed: number; replyRate: number } | null;
    trend: { date: string; sent: number; replies: number }[];
    recent: Msg[];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const META: Record<ChannelKey, { label: string; color: string; icon: ComponentType<any>; base: string; account: string; messagesLabel: string; intro: string }> = {
    email: {
        label: "Email",
        color: "#3B82F6",
        icon: Mail,
        base: "/dashboard/email",
        account: "mailbox",
        messagesLabel: "Sent & replies",
        intro: "Cold e-mail sequences from your own mailboxes, with AI replies and lead stages, alongside your voice calls.",
    },
    whatsapp: {
        label: "WhatsApp",
        color: "#25D366",
        icon: FaWhatsapp,
        base: "/dashboard/whatsapp",
        account: "WhatsApp Business number",
        messagesLabel: "Conversations",
        intro: "Approved WhatsApp templates to your leads and an AI that answers their replies, alongside your voice calls.",
    },
};

const STATUS_TONE: Record<string, "slate" | "blue" | "green" | "amber" | "red" | "violet"> = {
    queued: "slate",
    sent: "blue",
    delivered: "blue",
    opened: "violet",
    read: "violet",
    replied: "green",
    received: "green",
    bounced: "red",
    failed: "red",
    unsubscribed: "amber",
};

function SoonBanner({ channel }: { channel: ChannelKey }) {
    const m = META[channel];
    if (channel === "whatsapp") return null; // WhatsApp sends from the app now
    return (
        <Callout tone="blue" icon={Clock} title={`${m.label} sending launches after voice`}>
            You can already connect your {m.account}, and set up the knowledge base and AI replies on the Settings page. Everything is saved for your workspace. Messages and replies show up here as soon as the channel goes live.
        </Callout>
    );
}

export function ChannelOverview({ channel, top }: { channel: ChannelKey; top?: ReactNode }) {
    const m = META[channel];
    const [d, setD] = useState<Overview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(() => {
        setError(null);
        fetch(`/api/channels/${channel}?view=overview`, { cache: "no-store" })
            .then(async (r) => {
                const j = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
                setD(j);
            })
            .catch((e: Error) => setError(e.message));
    }, [channel]);
    useEffect(load, [load]);

    const t = d?.totals;
    const maxDay = Math.max(1, ...(d?.trend ?? []).map((x) => Math.max(x.sent, x.replies)));
    const setup = [
        { label: `Connect your ${m.account}`, done: !!d?.connection.connected, icon: channel === "email" ? Inbox : MessageSquare },
        { label: "Add your knowledge base (what the AI may say)", done: false, icon: BookOpen, optional: true },
        { label: "Set AI prompts and lead-stage triggers", done: false, icon: Bot, optional: true },
    ];

    return (
        <Page>
            <PageHeader
                icon={m.icon}
                accent={m.color}
                eyebrow={`${m.label} · Overview`}
                title={`${m.label} outreach`}
                description={m.intro}
                actions={
                    <>
                        <Button variant="ghost" icon={RefreshCw} onClick={load}>
                            Refresh
                        </Button>
                        <Link href={`${m.base}/settings`} className="sp-btn sp-btn-primary">
                            <Settings2 size={15} /> {m.label} settings
                        </Link>
                    </>
                }
            />
            <SoonBanner channel={channel} />
            {top}
            {error && <Callout tone="red" icon={TriangleAlert} title="Could not load">{error}</Callout>}
            {d && !d.configured && <Callout tone="amber" title="One database step left">Run supabase/migrations/shared/20261203_channel_messages.sql in Supabase to store {m.label} messages for your workspace.</Callout>}

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <StatCard label="Sent (30 days)" value={t ? t.sent.toLocaleString("en-US") : "—"} icon={Send} accent={m.color} />
                <StatCard label={channel === "email" ? "Opened" : "Read"} value={t ? t.opened.toLocaleString("en-US") : "—"} icon={MailOpen} accent="#8B5CF6" />
                <StatCard label="Replies" value={t ? t.replied.toLocaleString("en-US") : "—"} icon={Reply} accent="#10B981" />
                <StatCard label="Reply rate" value={t ? `${t.replyRate}%` : "—"} icon={CheckCircle2} accent="#14B8A6" />
                <StatCard label={channel === "email" ? "Bounced" : "Failed"} value={t ? t.bounced.toLocaleString("en-US") : "—"} icon={TriangleAlert} accent="#EF4444" />
            </div>

            <div className={top ? "grid gap-4" : "grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]"}>
                <Card title="Last 30 days" description="Messages sent and replies received per day." icon={Send} accent={m.color}>
                    {t && t.sent + t.replied > 0 ? (
                        <div className="flex h-40 items-end gap-[3px]">
                            {d!.trend.map((x) => (
                                <div key={x.date} className="flex flex-1 flex-col justify-end gap-[2px]" title={`${x.date}: ${x.sent} sent, ${x.replies} replies`}>
                                    <div className="rounded-sm" style={{ height: `${(x.replies / maxDay) * 100}%`, background: "#10B981", minHeight: x.replies ? 2 : 0 }} />
                                    <div className="rounded-sm" style={{ height: `${(x.sent / maxDay) * 100}%`, background: m.color, opacity: 0.75, minHeight: x.sent ? 2 : 0 }} />
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="py-10 text-center text-[12.5px]" style={{ color: "var(--text-3)" }}>
                            No {m.label} messages yet.
                        </p>
                    )}
                </Card>
                {/* a channel with its own guide on top (WhatsApp) doesn't repeat the setup list here */}
                {!top && (
                <Card title="Setup" description="What you can prepare today." icon={Settings2} accent={m.color}>
                    <ul className="space-y-2">
                        {setup.map((s) => (
                            <li key={s.label}>
                                <Link href={`${m.base}/settings`} className="glass-inset flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[12.5px] transition-colors hover:bg-tint/[0.04]">
                                    {s.done ? <CheckCircle2 size={15} className="text-success" /> : <Circle size={15} className="text-fg-4" />}
                                    <span className={s.done ? "font-semibold text-success" : "text-fg-2"}>{s.label}</span>
                                    <ArrowRight size={13} className="ml-auto text-fg-4" />
                                </Link>
                            </li>
                        ))}
                    </ul>
                    {d?.connection.accounts.length ? (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                            {d.connection.accounts.map((a) => (
                                <Badge key={`${a.provider}-${a.label}`} tone={a.paused ? "slate" : "green"} dot>
                                    {a.label ?? a.provider}
                                    {a.paused ? " · paused" : ""}
                                </Badge>
                            ))}
                        </div>
                    ) : null}
                </Card>
                )}
            </div>

            <Card
                title="Latest messages"
                icon={channel === "email" ? Inbox : MessageSquare}
                accent={m.color}
                actions={
                    <Link href={`${m.base}/messages`} className="text-[12.5px] font-semibold" style={{ color: m.color }}>
                        See all →
                    </Link>
                }
            >
                {d?.recent.length ? <MessageList channel={channel} items={d.recent} /> : <EmptyState icon={channel === "email" ? Inbox : MessageSquare} title="Nothing here yet" description={`Sent ${channel === "email" ? "e-mails" : "messages"} and replies will appear here.`} />}
            </Card>
        </Page>
    );
}

function MessageList({ channel, items, onChanged }: { channel: ChannelKey; items: Msg[]; onChanged?: () => void }) {
    const [open, setOpen] = useState<string | null>(null);
    return (
        <div className="divide-y" style={{ borderColor: "var(--line)" }}>
            {items.map((x) => (
                <div key={x.id} className="py-2.5">
                    <button type="button" onClick={() => setOpen(open === x.id ? null : x.id)} className="flex w-full items-center gap-3 text-left">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full" style={{ background: x.direction === "inbound" ? "rgba(52,211,153,0.15)" : "rgba(96,165,250,0.15)", color: x.direction === "inbound" ? "#10B981" : "rgb(var(--brand))" }}>
                            {x.direction === "inbound" ? <Reply size={13} /> : <Send size={13} />}
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-semibold text-fg">
                                {x.contact_name || x.contact || "Unknown"}
                                {x.contact_name && x.contact ? <span className="font-normal text-fg-3"> · {x.contact}</span> : null}
                            </span>
                            <span className="block truncate text-[12px]" style={{ color: "var(--text-3)" }}>
                                {channel === "email" && x.subject ? `${x.subject} — ` : ""}
                                {(x.body ?? "").slice(0, 140)}
                            </span>
                        </span>
                        <Badge tone={STATUS_TONE[x.status] ?? "slate"}>{x.status}</Badge>
                        <span className="hidden w-[120px] text-right text-[11.5px] text-fg-3 md:block">{fmtDate(x.sent_at, true)}</span>
                    </button>
                    {open === x.id && (
                        <div className="glass-inset ml-10 mt-2 whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-[12.5px] leading-relaxed text-fg">
                            {x.sender && <p className="mb-1 text-[11px] text-fg-3">{x.direction === "outbound" ? `From ${x.sender}` : `To ${x.sender}`}</p>}
                            {x.body || "(empty)"}
                            {x.error && <p className="mt-2 text-[12px] text-danger">{x.error}</p>}
                        </div>
                    )}
                    {open === x.id && channel === "whatsapp" && x.direction === "inbound" && x.contact && <WhatsAppReplyBox to={x.contact} onSent={onChanged} />}
                </div>
            ))}
        </div>
    );
}

export function ChannelMessages({ channel }: { channel: ChannelKey }) {
    const m = META[channel];
    const [dir, setDir] = useState<"all" | "outbound" | "inbound">("all");
    const [status, setStatus] = useState("");
    const [q, setQ] = useState("");
    const [query, setQuery] = useState("");
    const [d, setD] = useState<{ configured: boolean; messages: Msg[] } | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const t = setTimeout(() => setQuery(q), 350);
        return () => clearTimeout(t);
    }, [q]);
    const url = useMemo(() => {
        const p = new URLSearchParams({ view: "messages" });
        if (dir !== "all") p.set("direction", dir);
        if (status) p.set("status", status);
        if (query.trim()) p.set("q", query.trim());
        return `/api/channels/${channel}?${p}`;
    }, [channel, dir, status, query]);
    const load = useCallback(() => {
        setError(null);
        fetch(url, { cache: "no-store" })
            .then(async (r) => {
                const j = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
                setD(j);
            })
            .catch((e: Error) => setError(e.message));
    }, [url]);
    useEffect(load, [load]);

    const statuses = channel === "email" ? ["sent", "delivered", "opened", "replied", "bounced", "unsubscribed", "failed"] : ["sent", "delivered", "read", "replied", "received", "failed"];

    return (
        <Page>
            <PageHeader
                icon={channel === "email" ? Inbox : MessageSquare}
                accent={m.color}
                eyebrow={`${m.label} · ${m.messagesLabel}`}
                title={m.messagesLabel}
                description={`Every ${channel === "email" ? "e-mail" : "WhatsApp message"} sent to your leads and every reply, for this workspace only.`}
                actions={
                    <Button variant="ghost" icon={RefreshCw} onClick={load}>
                        Refresh
                    </Button>
                }
            />
            <SoonBanner channel={channel} />
            {d && !d.configured && <Callout tone="amber" title="One database step left">Run supabase/migrations/shared/20261203_channel_messages.sql in Supabase.</Callout>}
            {error && <Callout tone="red" icon={TriangleAlert} title="Could not load">{error}</Callout>}

            <div className="flex flex-col gap-3 md:flex-row md:items-center">
                <Tabs
                    value={dir}
                    onChange={setDir}
                    tabs={[
                        { value: "all", label: "All", icon: Inbox },
                        { value: "outbound", label: "Sent", icon: Send },
                        { value: "inbound", label: "Replies", icon: Reply },
                    ]}
                />
                <div className="flex flex-1 gap-2 md:justify-end">
                    <Select className="!w-[180px] shrink-0" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "", label: "Any status" }, ...statuses.map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))]} />
                    <div className="relative w-full max-w-[280px]">
                        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
                        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={channel === "email" ? "Search name, e-mail, subject" : "Search name or number"} className="!pl-8" />
                    </div>
                </div>
            </div>

            <Card>
                {d === null ? (
                    <p className="py-10 text-center text-[12.5px]" style={{ color: "var(--text-3)" }}>Loading…</p>
                ) : d.messages.length ? (
                    <MessageList channel={channel} items={d.messages} onChanged={load} />
                ) : (
                    <EmptyState icon={channel === "email" ? Inbox : MessageSquare} title="No messages" description={query || status || dir !== "all" ? "Nothing matches these filters." : `Nothing has been sent on ${m.label} yet.`} />
                )}
            </Card>
        </Page>
    );
}
