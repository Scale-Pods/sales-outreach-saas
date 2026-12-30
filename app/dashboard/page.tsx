"use client";

import { DateRangePicker, useDateRange } from "@/components/ui/date-range-picker";
import { useEffect, useState } from "react";
import Link from "next/link";
import { FaPhoneAlt, FaWhatsapp } from "react-icons/fa";
import {
    ArrowRight, ArrowUpRight, Ban, CheckCircle2, Circle, Inbox, LayoutDashboard, Loader2, Mail, MailOpen, MessageSquareReply, MousePointerClick,
    PhoneCall, Rocket, Send, Sparkles, Target, TrendingUp, Users, Zap,
} from "lucide-react";
import { Button, Page, PageHeader, StatCard, cx } from "@/components/saas/ui";
import { VoiceStats } from "@/components/voice/campaigns/voice-stats";
import { STACKS, type VoiceStack } from "@/lib/voice/stack";
import { useVoiceProfile } from "@/lib/voice/use-profile";
import { pollWhileVisible } from "@/lib/platform/poll-while-visible";

/**
 * Home: every channel at a glance.
 *  - All channels: leads reached, conversations, positive outcomes, outbound activity
 *  - One card per channel (Voice, Email, WhatsApp) with its key numbers
 *  - Getting started checklists (voice + email), only while something is left to do
 *  - Email performance, then the full voice stats
 * Data: /api/voice/setup-status, /api/voice/stats, /api/dashboard/overview (email + WhatsApp), all per workspace on the server.
 */
type VoiceStatus = {
    stack: VoiceStack;
    vapi: { connected: boolean };
    dialnexa: { connected: boolean };
    maqsam: { connected: boolean };
    flags: { billingConfirmed?: boolean };
    aiKey: string | null;
    vapiBillingIssue: { error: string; updated_at: string } | null;
    twilio: { connected: boolean; upgraded?: boolean | null; balance?: number | null; currency?: string | null };
    numbers: number;
    agents: number;
    deployed: number;
    campaigns: number;
};
type VoiceTotals = { calls: number; connected: number; positive: number; replyTracked: number; talkMinutes: number; cost: number; voicemail: number; noAnswer: number };
type Overview = {
    email: {
        inboxes: { total: number; active: number; needsAttention: number };
        campaigns: { total: number; active: number };
        leads: number;
        sent: number;
        replies: number;
        unreadReplies: number;
        contacted: number;
        replied: number;
        positive: number;
        bounced: number;
        unsubscribed: number;
        opens: number;
        clicks: number;
        replyRate: number;
        bounceRate: number;
        perDay: { day: string; sent: number; replies: number }[];
    };
    whatsapp: { live: boolean; sent: number; received: number; conversations?: number };
};

const VOICE = "#8B5CF6";
const EMAIL = "#3B82F6";
const WA = "#25D366";
const n = (v: number | undefined | null) => (v ?? 0).toLocaleString("en-IN");

export default function DashboardPage() {
    const { query } = useDateRange();
    const [st, setSt] = useState<VoiceStatus | null>(null);
    const [voice, setVoice] = useState<VoiceTotals | null>(null);
    const [ov, setOv] = useState<Overview | null>(null);
    const [name, setName] = useState("");

    useEffect(() => {
        const load = () =>
            fetch("/api/voice/setup-status", { cache: "no-store" })
                .then((r) => (r.ok ? r.json() : null))
                .then((d) => d && setSt(d))
                .catch(() => {});
        load();
        const stop = pollWhileVisible(load, 30000);
        fetch("/api/voice/guide", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => d?.name && setName(String(d.name).split(" ")[0]))
            .catch(() => {});
        return stop;
    }, []);

    useEffect(() => {
        let alive = true;
        const j = (u: string) => fetch(u, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        const load = () =>
            Promise.all([j(`/api/voice/stats?${query}`), j(`/api/dashboard/overview?${query}`)]).then(([v, o]) => {
                if (!alive) return;
                setVoice(v?.totals ?? { calls: 0, connected: 0, positive: 0, replyTracked: 0, talkMinutes: 0, cost: 0, voicemail: 0, noAnswer: 0 });
                if (o?.email) setOv(o);
            });
        load();
        const stop = pollWhileVisible(load, 30000);
        return () => {
            alive = false;
            stop();
        };
    }, [query]);

    const e = ov?.email;
    const prof = useVoiceProfile();
    // a new (or freshly reset) account has not picked its calling setup yet: show no Vapi steps until it does
    const choosing = prof.loaded && !prof.profile && !prof.existing;
    const stack = st?.stack ?? "twilio_vapi";
    const provider = choosing ? "Voice" : STACKS[stack].voice;
    const toSetup = "/dashboard/voice/setup#setup";
    // the accounts to connect differ per calling setup; the rest of the list is the same for everyone
    const accounts = !st
        ? []
        : stack === "dialnexa"
          ? [
                { label: "Connect Dialnexa", ok: st.dialnexa.connected, href: toSetup },
                { label: "Phone number in Dialnexa", ok: st.numbers > 0, href: toSetup },
            ]
          : [
                { label: "Connect Vapi", ok: st.vapi.connected, href: toSetup },
                // Vapi does not expose billing to API keys — this is the user's confirmation (setup guide / Agent studio)
                { label: "Card + auto-recharge on Vapi ($5 → $10)", ok: !!st.flags?.billingConfirmed, href: toSetup },
                ...(stack === "maqsam_vapi"
                    ? [{ label: "Connect your Maqsam line", ok: st.maqsam.connected, href: toSetup }]
                    : [
                          { label: "Connect Twilio", ok: st.twilio.connected, href: toSetup },
                          { label: "Upgrade Twilio (card added)", ok: st.twilio.connected ? st.twilio.upgraded ?? null : false, href: "https://console.twilio.com/us1/billing/manage-billing/upgrade", external: true },
                          { label: "Phone number in Vapi", ok: st.numbers > 0, href: toSetup },
                      ]),
            ];
    const voiceSetup = choosing
        ? [{ label: "Choose your calling setup (answer a few questions)", ok: false as boolean | null, href: "/dashboard/voice" }]
        : st
        ? [
              ...accounts,
              { label: "AI key for call analysis", ok: !!st.aiKey, href: toSetup },
              { label: "Agent built and deployed", ok: st.deployed > 0, href: st.agents ? "/dashboard/voice/setup#agents" : "/dashboard/voice/setup#templates" },
              { label: "First voice campaign", ok: st.campaigns > 0, href: "/dashboard/voice/campaigns" },
          ]
        : [];
    const emailSetup = e
        ? [
              { label: "Connect a sending inbox", ok: e.inboxes.total > 0, href: "/dashboard/email" },
              { label: "Create an email campaign", ok: e.campaigns.total > 0, href: "/dashboard/email?tab=campaigns" },
              { label: "Add leads to a campaign", ok: e.leads > 0, href: "/dashboard/email?tab=campaigns" },
              { label: "Start sending", ok: e.campaigns.active > 0 || e.sent > 0, href: "/dashboard/email?tab=campaigns" },
          ]
        : [];

    const loading = !voice || !e;
    const reached = (voice?.calls ?? 0) + (e?.contacted ?? 0);
    const conversations = (voice?.replyTracked ?? 0) + (e?.replied ?? 0) + (ov?.whatsapp.conversations ?? 0);
    const positive = (voice?.positive ?? 0) + (e?.positive ?? 0);
    const outbound = (voice?.calls ?? 0) + (e?.sent ?? 0) + (ov?.whatsapp.sent ?? 0);

    return (
        <Page>
            <PageHeader
                icon={LayoutDashboard}
                accent={VOICE}
                eyebrow="Dashboard"
                title={name ? `Welcome back, ${name}` : "Dashboard"}
                description="Voice, email and WhatsApp at a glance: reach, conversations and positive outcomes across every channel."
                actions={
                    <>
                        <Button variant="secondary" icon={Inbox} href="/dashboard/email?tab=unibox">
                            Unibox
                        </Button>
                        <Button variant="secondary" icon={Send} href="/dashboard/email?tab=campaigns">
                            Email campaigns
                        </Button>
                        <Button variant="primary" icon={Rocket} href="/dashboard/voice/campaigns">
                            Voice campaigns
                        </Button>
                    </>
                }
            />

            {st?.vapiBillingIssue && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4" style={{ background: "rgba(239,68,68,0.10)", border: "1px solid rgba(239,68,68,0.45)" }}>
                    <div>
                        <p className="text-[14px] font-semibold text-danger">{provider} stopped a call for a billing reason</p>
                        <p className="mt-0.5 text-[12.5px] text-fg-2">“{st.vapiBillingIssue.error.slice(0, 160)}”. {stack === "dialnexa" ? "Add balance in Dialnexa" : "Add credits or a card in Vapi and turn on auto-recharge ($5 → $10)"}, otherwise campaign calls keep failing.</p>
                    </div>
                    <a href={stack === "dialnexa" ? "https://app.dialnexa.com" : "https://dashboard.vapi.ai/org/billing"} target="_blank" rel="noreferrer" className="sp-btn sp-btn-primary sp-btn-sm">
                        Open {provider} billing
                    </a>
                </div>
            )}
            {e && e.inboxes.needsAttention > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4" style={{ background: "rgba(245,158,11,0.10)", border: "1px solid rgba(245,158,11,0.45)" }}>
                    <p className="text-[13px] text-fg">
                        <b className="text-warning">{e.inboxes.needsAttention} email inbox{e.inboxes.needsAttention === 1 ? "" : "es"} {e.inboxes.needsAttention === 1 ? "needs" : "need"} reconnecting.</b> Sending from {e.inboxes.needsAttention === 1 ? "it is" : "them is"} paused until you reconnect.
                    </p>
                    <Link href="/dashboard/email" className="sp-btn sp-btn-primary sp-btn-sm">
                        Open email accounts
                    </Link>
                </div>
            )}

            {/* All channels */}
            <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-fg">All channels</h2>
                    <DateRangePicker />
                </div>
                <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                    <StatCard label="Leads reached" icon={Users} accent="#6366F1" value={loading ? "…" : n(reached)} hint={`${n(voice?.calls)} called · ${n(e?.contacted)} emailed`} />
                    <StatCard label="Conversations" icon={MessageSquareReply} accent="#10B981" value={loading ? "…" : n(conversations)} hint={`${n(voice?.replyTracked)} real calls · ${n(e?.replied)} email replies · ${n(ov?.whatsapp.conversations)} WhatsApp`} />
                    <StatCard label="Positive outcomes" icon={Target} accent="#DB2777" value={loading ? "…" : n(positive)} hint={`${n(voice?.positive)} calls · ${n(e?.positive)} email leads`} />
                    <StatCard label="Outbound activity" icon={Zap} accent="#F59E0B" value={loading ? "…" : n(outbound)} hint={`${n(voice?.calls)} calls · ${n(e?.sent)} emails · ${n(ov?.whatsapp.sent)} WhatsApp`} />
                </div>
            </section>

            {/* Channels */}
            <section className="grid gap-3 lg:grid-cols-3">
                <ChannelCard
                    color={VOICE}
                    icon={FaPhoneAlt}
                    title="Voice"
                    subtitle={st ? `${st.deployed} live agent${st.deployed === 1 ? "" : "s"} · ${st.numbers} number${st.numbers === 1 ? "" : "s"}` : "AI voice agents"}
                    href="/dashboard/voice"
                    rows={[
                        ["Calls placed", n(voice?.calls)],
                        ["Connected", n(voice?.connected)],
                        ["Real conversations", n(voice?.replyTracked)],
                        ["Positive", n(voice?.positive)],
                        ["Talk minutes", n(voice?.talkMinutes)],
                        [`${provider} cost`, `$${(voice?.cost ?? 0).toFixed(2)}`],
                    ]}
                />
                <ChannelCard
                    color={EMAIL}
                    icon={Mail}
                    title="Email"
                    subtitle={e ? `${e.inboxes.active} inbox${e.inboxes.active === 1 ? "" : "es"} · ${e.campaigns.active} active campaign${e.campaigns.active === 1 ? "" : "s"}` : "Cold email"}
                    href="/dashboard/email?tab=campaigns"
                    badge={e && e.unreadReplies > 0 ? `${n(e.unreadReplies)} unread` : undefined}
                    rows={[
                        ["Emails sent", n(e?.sent)],
                        ["Leads contacted", n(e?.contacted)],
                        ["Replies", n(e?.replied)],
                        ["Reply rate", `${e?.replyRate ?? 0}%`],
                        ["Positive", n(e?.positive)],
                        ["Bounce rate", `${e?.bounceRate ?? 0}%`],
                    ]}
                />
                <ChannelCard
                    color={WA}
                    icon={FaWhatsapp}
                    title="WhatsApp"
                    subtitle="Business messaging"
                    href="/dashboard/whatsapp"
                    rows={[
                        ["Messages sent", n(ov?.whatsapp.sent)],
                        ["Replies received", n(ov?.whatsapp.received)],
                    ]}
                />
            </section>

            {/* Getting started */}
            <GettingStarted voice={voiceSetup} email={emailSetup} loading={!st || !e} twilio={st?.twilio} />

            {/* Email performance */}
            <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.015em] text-fg">
                        <Mail size={15} style={{ color: EMAIL }} /> Email performance
                    </h2>
                    <Link href="/dashboard/email?tab=reports" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-fg-2 hover:text-fg">
                        Full email reports <ArrowUpRight size={13} />
                    </Link>
                </div>
                <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                    <StatCard label="Emails sent" icon={Send} accent={EMAIL} value={n(e?.sent)} hint={`${n(e?.contacted)} leads contacted`} />
                    <StatCard label="Opens" icon={MailOpen} accent="#6366F1" value={n(e?.opens)} hint="Bots and scanners excluded" />
                    <StatCard label="Clicks" icon={MousePointerClick} accent="#F59E0B" value={n(e?.clicks)} hint="Tracked link clicks" />
                    <StatCard label="Replies" icon={MessageSquareReply} accent="#10B981" value={n(e?.replied)} hint={`${e?.replyRate ?? 0}% reply rate · ${n(e?.unreadReplies)} unread`} />
                    <StatCard label="Positive leads" icon={Sparkles} accent="#DB2777" value={n(e?.positive)} hint="Interested, meeting booked or won" />
                    <StatCard label="Bounced" icon={Ban} accent="#EF4444" value={n(e?.bounced)} hint={`${e?.bounceRate ?? 0}% bounce rate`} />
                    <StatCard label="Unsubscribed" icon={Ban} accent="#94A3B8" value={n(e?.unsubscribed)} hint="Removed from future sends" />
                    <StatCard label="Active campaigns" icon={TrendingUp} accent={EMAIL} value={n(e?.campaigns.active)} hint={`${n(e?.campaigns.total)} total · ${n(e?.leads)} leads`} />
                </div>
                <EmailPerDay rows={e?.perDay ?? []} />
            </section>

            {/* Voice performance */}
            <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.015em] text-fg">
                        <PhoneCall size={15} style={{ color: VOICE }} /> Voice performance
                    </h2>
                    <Link href="/dashboard/voice/analytics" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-fg-2 hover:text-fg">
                        Full voice analytics <ArrowUpRight size={13} />
                    </Link>
                </div>
                <VoiceStats />
            </section>
        </Page>
    );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ChannelCard({ color, icon: Icon, title, subtitle, href, rows, badge, muted }: { color: string; icon: any; title: string; subtitle: string; href: string; rows: [string, string][]; badge?: string; muted?: boolean }) {
    return (
        <Link href={href} className={cx("glass glass-hover group relative block overflow-hidden rounded-2xl p-5", muted && "opacity-80")}>
            <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-tint/[0.08] bg-tint/[0.04]">
                        <Icon size={16} style={{ color }} />
                    </span>
                    <div>
                        <p className="text-[15px] font-semibold text-fg">{title}</p>
                        <p className="text-[12px] text-fg-3">{subtitle}</p>
                    </div>
                </div>
                {badge ? (
                    <span className="rounded bg-tint/[0.06] px-1.5 py-0.5 text-[11px] font-medium text-fg-3">
                        {badge}
                    </span>
                ) : (
                    <ArrowRight size={15} className="mt-1 text-fg-4 transition-transform group-hover:translate-x-0.5 group-hover:text-fg-2" />
                )}
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
                {rows.map(([k, v]) => (
                    <div key={k}>
                        <dt className="text-[11.5px] text-fg-3">{k}</dt>
                        <dd className="text-[17px] font-semibold tabular-nums tracking-[-0.02em] text-fg">{v}</dd>
                    </div>
                ))}
            </dl>
        </Link>
    );
}

type Item = { label: string; ok: boolean | null; href: string; external?: boolean };
function GettingStarted({ voice, email, loading, twilio }: { voice: Item[]; email: Item[]; loading: boolean; twilio?: VoiceStatus["twilio"] }) {
    if (loading)
        return (
            <div className="glass flex items-center gap-2 rounded-2xl p-5 text-[13px] text-fg-2">
                <Loader2 size={15} className="animate-spin" /> Checking your setup…
            </div>
        );
    const lists = [
        { key: "voice", title: "Voice: AI caller", color: VOICE, items: voice },
        { key: "email", title: "Email: cold outreach", color: EMAIL, items: email },
    ].filter((l) => l.items.some((i) => i.ok === false));
    if (!lists.length) return null;
    const all = [...voice, ...email];
    const done = all.filter((i) => i.ok === true).length;
    return (
        <section className="glass rounded-2xl p-5">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <div>
                    <p className="sp-eyebrow mb-1">
                        Getting started
                    </p>
                    <p className="text-[17px] font-semibold tracking-[-0.02em] text-fg">Finish setting up your channels</p>
                </div>
                <p className="text-[13px] text-fg-2">
                    <b className="text-[20px] text-fg">{done}</b> / {all.length} done
                </p>
            </div>
            <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-tint/[0.07]">
                <div className="h-full rounded-full transition-all" style={{ width: `${(done / Math.max(1, all.length)) * 100}%`, background: "rgb(var(--brand))" }} />
            </div>
            <div className={cx("grid gap-5", lists.length > 1 && "lg:grid-cols-2")}>
                {lists.map((l) => (
                    <div key={l.key}>
                        <p className="mb-2 text-[12px] font-medium " style={{ color: l.color }}>
                            {l.title} · {l.items.filter((i) => i.ok === true).length}/{l.items.length}
                        </p>
                        <div className="grid gap-2">
                            {l.items.map((i) => {
                                const body = (
                                    <>
                                        {i.ok === true ? <CheckCircle2 size={16} className="shrink-0 text-success" /> : <Circle size={16} className="shrink-0 text-fg-4" />}
                                        <span className={i.ok === true ? "flex-1 text-fg-2 line-through" : "flex-1 font-medium text-fg"}>{i.label}</span>
                                        {i.ok !== true && <ArrowRight size={14} className="shrink-0 text-fg-3" />}
                                    </>
                                );
                                const cls = "glass-inset flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px] transition-colors hover:bg-tint/[0.05]";
                                return i.external ? (
                                    <a key={i.label} href={i.href} target="_blank" rel="noreferrer" className={cls}>
                                        {body}
                                    </a>
                                ) : (
                                    <Link key={i.label} href={i.href} className={cls}>
                                        {body}
                                    </Link>
                                );
                            })}
                        </div>
                        {l.key === "voice" && twilio?.balance !== null && twilio?.balance !== undefined && (
                            <p className="mt-3 text-[12px] text-fg-3">
                                Twilio balance: <b className="text-fg">{twilio.currency === "USD" || !twilio.currency ? "$" : `${twilio.currency} `}{twilio.balance.toFixed(2)}</b>
                            </p>
                        )}
                    </div>
                ))}
            </div>
        </section>
    );
}

function EmailPerDay({ rows }: { rows: { day: string; sent: number; replies: number }[] }) {
    if (!rows.length)
        return (
            <div className="glass rounded-2xl p-5 text-[13px] text-fg-3">
                No emails in this period yet. Connect an inbox and start a campaign to see daily sends and replies here.
            </div>
        );
    const max = Math.max(1, ...rows.map((r) => r.sent + r.replies));
    const show = rows.slice(-45);
    return (
        <div className="glass rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
                <p className="text-[13px] font-semibold text-fg">Emails per day</p>
                <p className="flex items-center gap-3 text-[11.5px] text-fg-3">
                    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: EMAIL }} /> Sent</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#34D399]" /> Replies</span>
                </p>
            </div>
            <div className="flex h-32 items-end gap-1">
                {show.map((r) => (
                    <div key={r.day} className="flex h-full flex-1 flex-col justify-end gap-0.5" title={`${r.day}: ${r.sent} sent · ${r.replies} replies`}>
                        <div className="rounded-t-sm bg-[#34D399]" style={{ height: `${(r.replies / max) * 100}%`, minHeight: r.replies ? 2 : 0 }} />
                        <div className="rounded-t-sm" style={{ background: EMAIL, height: `${(r.sent / max) * 100}%`, minHeight: r.sent ? 2 : 0 }} />
                    </div>
                ))}
            </div>
        </div>
    );
}
