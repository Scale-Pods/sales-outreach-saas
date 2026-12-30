"use client";

/**
 * The WhatsApp overview: what needs someone now, how the chosen dates went (against the dates before),
 * where messages drop off, what people wrote back, and how each campaign is getting on. Everything is
 * read from the workspace's own messages and campaigns.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, BarChart2, Inbox, MessageSquare, RefreshCw, Reply, Send, Settings2, TriangleAlert } from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Page, PageHeader, cx, fmtDate, WIDE } from "@/components/saas/ui";
import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { CampaignIcon } from "@/components/platform/campaign-icon";
import { Bars, COLORS, NothingBefore, REPLIES, SENDS, Tile, Trend, hasActivity, type Answer } from "@/components/whatsapp/analytics";
import { WhatsAppGettingStarted } from "@/components/whatsapp/getting-started";
import { WhatsAppNumberHealth } from "@/components/whatsapp/number-health";
import { REPLY_LABEL } from "@/lib/whatsapp/reply-groups";

type Chat = { contact: string; name: string | null; last_body: string | null; last_at: string; last_inbound_at: string | null; unanswered: number; drafts: number; paused: boolean; window_open: boolean };
type Campaign = { id: string; name: string; status: string; counts?: Record<string, number>; problem?: { last_error: string | null } | null; rating_hold?: string | null };
type Msg = { id: string; direction: "outbound" | "inbound"; status: string; contact: string | null; contact_name: string | null; body: string | null; error: string | null; sent_at: string };
type Recent = { configured: boolean; recent: Msg[] };

const n = (x: number) => x.toLocaleString();
const pct = (part: number, of: number) => (of ? `${Math.round((part / of) * 1000) / 10}%` : "0%");
const CAMPAIGN_TONE: Record<string, "slate" | "green" | "amber" | "blue"> = { active: "green", paused: "amber", completed: "blue", draft: "slate" };
const MESSAGE_TONE: Record<string, "slate" | "blue" | "green" | "amber" | "red" | "violet"> = { queued: "slate", sent: "blue", delivered: "blue", read: "violet", replied: "green", received: "green", failed: "red" };

/** One part of the page, loaded on its own so a slow or failing one doesn't hold back the rest. */
function useJson<T>(url: string, tick: number) {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const run = useRef(0);
    useEffect(() => {
        const mine = ++run.current;
        setLoading(true);
        setError(null);
        fetch(url, { cache: "no-store" })
            .then(async (r) => {
                const j = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
                // a slow answer for an earlier choice must not replace the current one
                if (mine === run.current) setData(j as T);
            })
            .catch((e: Error) => mine === run.current && setError(e.message))
            .finally(() => mine === run.current && setLoading(false));
    }, [url, tick]);
    return { data, error, loading };
}

const Placeholder = ({ className }: { className: string }) => <div className={cx("glass animate-pulse rounded-lg", className)} />;

/** Where messages drop off on the way from sent to interested. */
function Funnel({ steps }: { steps: { label: string; count: number; color: string }[] }) {
    const top = Math.max(steps[0]?.count ?? 0, 1);
    return (
        <ol>
            {steps.map((s) => (
                <li key={s.label} className="grid grid-cols-[76px_minmax(0,1fr)_84px] items-center gap-3 text-[12.5px]">
                    <span className="text-fg-2">{s.label}</span>
                    {/* the left edge is one baseline down all five rows */}
                    <span className="border-l py-2" style={{ borderColor: "var(--line-strong)" }}>
                        <span className="block h-2.5 rounded-r-[4px]" style={{ width: `${s.count ? Math.max(1.5, (s.count / top) * 100) : 0}%`, background: s.color }} />
                    </span>
                    <span className="text-right tabular-nums text-fg">
                        {n(s.count)} <span className="text-[11px] text-fg-3">{pct(s.count, steps[0].count)}</span>
                    </span>
                </li>
            ))}
        </ol>
    );
}

function More({ href, children }: { href: string; children: ReactNode }) {
    return (
        <Link href={href} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-fg-2 underline-offset-2 hover:underline">
            {children} <ArrowRight size={12} />
        </Link>
    );
}

export function WhatsAppOverview() {
    const { query } = useDateRange();
    const [tick, setTick] = useState(0);
    const [tz] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    const stats = useJson<Answer>(`/api/whatsapp/analytics?${query}&tz=${encodeURIComponent(tz)}`, tick);
    const chats = useJson<{ conversations: Chat[] }>("/api/whatsapp/conversations?attention=1&limit=200", tick);
    const campaigns = useJson<{ campaigns: Campaign[] }>("/api/whatsapp/campaigns", tick);
    const latest = useJson<Recent>("/api/channels/whatsapp?view=overview", tick);
    const refresh = useCallback(() => setTick((t) => t + 1), []);

    const d = stats.data;
    const t = d?.totals;
    const p = d?.previous;
    const before = hasActivity(p) ? p : undefined;
    const nothingSent = Boolean(d && d.empty);

    const waiting = (chats.data?.conversations ?? []).filter((c) => c.unanswered > 0 || c.drafts > 0);
    const drafts = waiting.reduce((a, c) => a + c.drafts, 0);
    // running first, then the ones that need a hand, then the rest
    const order: Record<string, number> = { active: 0, paused: 1, draft: 2, completed: 3 };
    const list = [...(campaigns.data?.campaigns ?? [])].sort((a, b) => (order[a.status] ?? 4) - (order[b.status] ?? 4));
    const running = list.filter((c) => c.status === "active").length;
    const byCampaign = new Map((d?.campaigns ?? []).map((c) => [c.key, c]));
    const errors = [stats.error, chats.error, campaigns.error, latest.error].filter(Boolean);
    const busy = stats.loading || chats.loading || campaigns.loading || latest.loading;

    return (
        <Page width={WIDE}>
            <style>{COLORS}</style>
            <PageHeader
                title="WhatsApp overview"
                description="What needs you now, how your messages are doing and what people wrote back."
                actions={
                    <>
                        <DateRangePicker />
                        <Button variant="ghost" icon={RefreshCw} loading={busy && Boolean(d)} onClick={refresh}>
                            Refresh
                        </Button>
                        <Button variant="primary" icon={Settings2} href="/dashboard/whatsapp/settings">
                            WhatsApp settings
                        </Button>
                    </>
                }
            />
            <WhatsAppGettingStarted />
            <WhatsAppNumberHealth />
            {errors.length > 0 && (
                <Callout tone="red" icon={TriangleAlert} title="Some of this page couldn't load">
                    {errors[0]}
                </Callout>
            )}
            {latest.data && !latest.data.configured && <Callout tone="amber" title="Not switched on yet">WhatsApp message history isn&apos;t switched on for your account yet. Please contact support.</Callout>}

            <div className="wa-viz space-y-5">
                {!d && !stats.error && (
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-6" aria-busy="true" aria-label="Loading figures">
                        {Array.from({ length: 6 }, (_, i) => (
                            <Placeholder key={i} className="h-[88px]" />
                        ))}
                    </div>
                )}
                {d && nothingSent && (
                    <Card panel>
                        <EmptyState
                            flat
                            icon={BarChart2}
                            title="Nothing sent in these dates"
                            description="Once a campaign sends, you'll see delivery, reads and replies here. Try other dates, or start a campaign."
                            action={<Button variant="secondary" href="/dashboard/whatsapp/campaigns">Go to campaigns</Button>}
                        />
                    </Card>
                )}
                {d && t && !nothingSent && (
                    <div className={cx("space-y-5 transition-opacity", stats.loading && "opacity-60")}>
                        {d.truncated && <Callout tone="blue" title="Showing the newest messages">There are more messages in these dates than this page counts at once. Pick fewer days for exact numbers.</Callout>}
                        <div className="sp-panel grid grid-cols-2 gap-x-4 gap-y-1 p-1 md:grid-cols-3 lg:grid-cols-6">
                            <Tile label="Sent" value={n(t.sent)} now={t.sent} before={before?.sent} />
                            <Tile label="Delivered" value={pct(t.delivered, t.sent)} detail={`${n(t.delivered)} of ${n(t.sent)}`} now={t.delivered} before={before?.delivered} />
                            <Tile label="Read" value={pct(t.read, t.sent)} detail={`${n(t.read)} of ${n(t.sent)}`} now={t.read} before={before?.read} hint="Some people turn off read receipts, so the real number can be higher." />
                            <Tile label="Replies" value={pct(t.replied, t.sent)} detail={`${n(t.replied)} of ${n(t.sent)}`} now={t.replied} before={before?.replied} hint="People who wrote back, each counted once." />
                            <Tile label="Positive replies" value={n(t.positive)} now={t.positive} before={before?.positive} hint="Interested, or wants to book." />
                            <Tile label="Failed" value={n(t.failed)} now={t.failed} before={before?.failed} lowerIsBetter />
                            {p && !before && <NothingBefore />}
                        </div>

                        <div className="grid gap-5 lg:grid-cols-2">
                            <Card panel title="From sent to interested" description="Each bar as a share of what was sent.">
                                <Funnel
                                    steps={[
                                        { label: "Sent", count: t.sent, color: "var(--v-sent)" },
                                        { label: "Delivered", count: t.delivered, color: "var(--v-delivered)" },
                                        { label: "Read", count: t.read, color: "var(--v-read)" },
                                        { label: "Replied", count: t.replied, color: "var(--v-replied)" },
                                        { label: "Interested", count: t.positive, color: "var(--v-positive)" },
                                    ]}
                                />
                            </Card>
                            <Card panel title="What people said" description="Each person once, by what they meant.">
                                {d.groups.length ? (
                                    <Bars rows={[...d.groups].sort((a, b) => b.count - a.count).slice(0, 6).map((g) => ({ key: g.group, label: REPLY_LABEL[g.group], count: g.count }))} color="var(--v-positive)" />
                                ) : (
                                    <p className="text-[13px] text-fg-3">No replies in these dates.</p>
                                )}
                            </Card>
                        </div>

                        <div className="grid gap-5 lg:grid-cols-2">
                            <Card panel title="Messages by day">
                                <Trend data={d.days} series={SENDS} empty="Nothing sent on these days." />
                            </Card>
                            <Card panel title="Campaign replies by day">
                                <Trend data={d.days} series={REPLIES} empty="No replies on these days." />
                            </Card>
                        </div>

                        {d.failures.length > 0 && (
                            <Card panel title="Why messages didn't arrive" description="The most common reasons Meta gave." actions={<More href="/dashboard/whatsapp/analytics">Full analytics</More>}>
                                <Bars rows={d.failures.slice(0, 3).map((f) => ({ key: `${f.category}:${f.reason}`, label: f.reason, note: f.guidance, count: f.count }))} color="var(--v-failed)" />
                            </Card>
                        )}
                    </div>
                )}

                <div className="grid gap-5 lg:grid-cols-2">
                    <Card
                        panel
                        title={waiting.length ? `Waiting for a reply · ${waiting.length}` : "Waiting for a reply"}
                        description={drafts ? `${drafts} AI ${drafts === 1 ? "reply is" : "replies are"} ready for you to check.` : "Chats where the last word is theirs."}
                        actions={<More href="/dashboard/whatsapp/messages">All conversations</More>}
                    >
                        {!chats.data && !chats.error ? (
                            <Placeholder className="h-[120px]" />
                        ) : waiting.length ? (
                            <ul className="divide-y divide-tint/[0.08]">
                                {waiting.slice(0, 5).map((c) => (
                                    <li key={c.contact}>
                                        <Link href={`/dashboard/whatsapp/messages?contact=${encodeURIComponent(c.contact)}`} className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-tint/[0.04]">
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-[13px] font-semibold text-fg">{c.name || c.contact}</span>
                                                <span className="block truncate text-[12px] text-fg-3">{c.last_body || "Sent a file"}</span>
                                            </span>
                                            <span className="shrink-0 text-right">
                                                <span className="block text-[11.5px] text-fg-3">{fmtDate(c.last_at, true)}</span>
                                                {c.drafts > 0 ? <Badge tone="violet" dot>Reply ready</Badge> : !c.window_open ? <Badge tone="amber" dot>24 hours over</Badge> : null}
                                            </span>
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <EmptyState flat icon={MessageSquare} title="You're caught up" description="New replies from your leads will show here." />
                        )}
                    </Card>

                    <Card panel title="Campaigns" description={list.length ? `${running} running of ${list.length}.` : "Your WhatsApp sequences."} actions={<More href="/dashboard/whatsapp/campaigns">All campaigns</More>}>
                        {!campaigns.data && !campaigns.error ? (
                            <Placeholder className="h-[120px]" />
                        ) : list.length ? (
                            <ul className="space-y-4">
                                {list.slice(0, 5).map((c) => {
                                    const total = c.counts?.total ?? 0;
                                    const finished = c.counts?.finished ?? 0;
                                    const period = byCampaign.get(c.id);
                                    return (
                                        <li key={c.id} className="flex items-start gap-3">
                                            <CampaignIcon seed={c.id} size={32} />
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center justify-between gap-2">
                                                    <p className="truncate text-[13px] font-semibold text-fg">{c.name}</p>
                                                    <Badge tone={CAMPAIGN_TONE[c.status] ?? "slate"} dot className="capitalize">
                                                        {c.status}
                                                    </Badge>
                                                </div>
                                                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-tint/[0.08]" role="progressbar" aria-label={`${c.name}: leads finished`} aria-valuemin={0} aria-valuemax={total} aria-valuenow={finished}>
                                                    <div className="h-full rounded-full" style={{ width: `${total ? (finished / total) * 100 : 0}%`, background: "var(--v-delivered)" }} />
                                                </div>
                                                <p className="mt-1 text-[11.5px] tabular-nums text-fg-3">
                                                    {total ? `${n(finished)} of ${n(total)} leads finished` : "No leads yet"}
                                                    {period && period.sent ? ` · ${n(period.sent)} sent, ${pct(period.replied, period.sent)} replied in these dates` : ""}
                                                </p>
                                                {c.problem?.last_error && <p className="mt-0.5 line-clamp-2 text-[11.5px] text-warning">{c.problem.last_error}</p>}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : (
                            <EmptyState flat icon={Send} title="No campaigns yet" description="Create one, add leads with a WhatsApp number, then start it." />
                        )}
                    </Card>
                </div>

                <Card panel title="Latest messages" actions={<More href="/dashboard/whatsapp/messages">See all</More>}>
                    {!latest.data && !latest.error ? (
                        <Placeholder className="h-[120px]" />
                    ) : latest.data?.recent.length ? (
                        <MessageList items={latest.data.recent} />
                    ) : (
                        <EmptyState flat icon={Inbox} title="Nothing here yet" description="Sent messages and replies will appear here." />
                    )}
                </Card>
            </div>
        </Page>
    );
}

function MessageList({ items }: { items: Msg[] }) {
    const [open, setOpen] = useState<string | null>(null);
    const knownNames = new Map<string, string>();
    for (const m of items) {
        if (m.contact && m.contact_name && !knownNames.has(m.contact)) {
            knownNames.set(m.contact, m.contact_name);
        }
    }
    return (
        <div className="divide-y divide-tint/[0.08]">
            {items.map((x) => {
                const displayName = x.contact_name || (x.contact ? knownNames.get(x.contact) : null) || null;
                return (
                <div key={x.id} className="py-2.5">
                    <button type="button" aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? null : x.id)} className="flex w-full items-center gap-3 text-left">
                        {x.direction === "inbound" ? <Reply size={14} className="shrink-0 text-success" aria-label="Received" /> : <Send size={14} className="shrink-0 text-fg-3" aria-label="Sent" />}
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-semibold text-fg">
                                {displayName || x.contact || "Unknown"}
                                {displayName && x.contact ? <span className="font-normal text-fg-3"> · {x.contact}</span> : null}
                            </span>
                            <span className="block truncate text-[12px] text-fg-3">{(x.body ?? "").slice(0, 140)}</span>
                        </span>
                        <Badge tone={MESSAGE_TONE[x.status] ?? "slate"} dot className="capitalize">{x.status}</Badge>
                        <span className="hidden w-[120px] text-right text-[11.5px] text-fg-3 md:block">{fmtDate(x.sent_at, true)}</span>
                    </button>
                    {open === x.id && (
                        <div className="ml-[26px] mt-2">
                            <div className="glass-inset whitespace-pre-wrap rounded-lg px-3.5 py-2.5 text-[12.5px] leading-relaxed text-fg">
                                {x.body || "(empty)"}
                                {x.error && <p className="mt-2 text-[12px] text-danger">{x.error}</p>}
                            </div>
                            {x.contact && (
                                <Link href={`/dashboard/whatsapp/messages?contact=${encodeURIComponent(x.contact)}`} className="mt-2 inline-block text-[12.5px] font-medium text-brand hover:underline">
                                    Open this chat
                                </Link>
                            )}
                        </div>
                    )}
                </div>
                );
            })}
        </div>
    );
}
