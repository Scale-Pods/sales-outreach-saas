"use client";

import { Fragment } from "react";
import { FaWhatsapp } from "react-icons/fa";
import { AlertTriangle, CircleCheck, Mail, Pause, PenLine, Play } from "lucide-react";
import { Badge, Button, Card, StatRow, StepperRow, ToggleRow } from "@/components/saas/ui";
import { templateTitle } from "@/components/whatsapp/flow-canvas";
import { WhatsAppGoodPractice } from "@/components/whatsapp/good-practice";
import { CHANNEL_LABEL } from "./list";
import type { Campaign, Channel, Detail, Rules } from "./types";

const LOOK = { email: { icon: Mail, color: "#3B82F6" }, whatsapp: { icon: FaWhatsapp, color: "#10B981" } } as const;

/** The day each message goes: the channel's first day, then each wait on top. */
function daysOf(c: Campaign, rules: Rules) {
    let day = c.channel === "email" ? 1 + (c.steps[0]?.delay_days ?? 0) : (rules.start_day?.whatsapp ?? 1);
    return c.steps.map((s, i) => {
        if (i > 0) day += s.delay_days;
        return { day, title: c.channel === "whatsapp" ? (s.title ? templateTitle(s.title) : "") : s.title || (i > 0 ? "Reply in the same thread" : "") };
    });
}

/** Both channels on one dotted canvas, a column a day, so the order people get things in reads at a glance. */
function Timeline({ campaigns, rules, onOpen }: { campaigns: Campaign[]; rules: Rules; onOpen: (c: Channel) => void }) {
    const lanes = [...campaigns].sort((a, b) => a.channel.localeCompare(b.channel)).map((c) => ({ campaign: c, messages: daysOf(c, rules) }));
    const days = [...new Set(lanes.flatMap((l) => l.messages.map((m) => m.day)))].sort((a, b) => a - b);
    if (!days.length) days.push(1);
    return (
        <div className="overflow-x-auto border-b py-4" style={{ borderColor: "var(--line)", backgroundImage: "radial-gradient(var(--line-strong) 1px, transparent 1px)", backgroundSize: "18px 18px" }}>
            <div className="grid min-w-max items-stretch gap-x-3 gap-y-3" style={{ gridTemplateColumns: `110px repeat(${days.length}, minmax(190px, 230px))` }}>
                <span />
                {days.map((d) => (
                    <p key={d} className="text-center text-[11.5px] font-semibold text-fg-3">
                        Day {d}
                    </p>
                ))}
                {lanes.map(({ campaign: c, messages }) => {
                    const { icon: Icon, color } = LOOK[c.channel];
                    return (
                        <Fragment key={c.id}>
                            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-fg">
                                <span className="flex h-8 w-8 items-center justify-center rounded-xl" style={{ background: `${color}1f`, color }}>
                                    <Icon size={15} />
                                </span>
                                {CHANNEL_LABEL[c.channel]}
                            </div>
                            {days.map((day) => {
                                const here = messages.map((m, i) => ({ ...m, i })).filter((m) => m.day === day);
                                const none = !messages.length && day === days[0];
                                return (
                                    <div key={day} className="relative flex flex-col justify-center gap-2">
                                        <span aria-hidden className="absolute -inset-x-1.5 top-1/2 h-px" style={{ background: "var(--line-strong)" }} />
                                        {here.map((m) => (
                                            <button key={m.i} type="button" onClick={() => onOpen(c.channel)} className="relative rounded-2xl border p-3 text-left shadow-sm transition-all hover:-translate-y-px hover:shadow-md" style={{ background: "rgb(var(--surface))", borderColor: m.title ? "var(--line-strong)" : "rgb(var(--warning) / 0.6)" }}>
                                                <span className="block text-[11px] text-fg-3">{c.channel === "email" ? "Email" : "Message"} {m.i + 1}</span>
                                                <span className={`block truncate text-[13px] font-semibold ${m.title ? "text-fg" : "text-warning"}`}>{m.title || (c.channel === "email" ? "Write this email" : "Choose a template")}</span>
                                            </button>
                                        ))}
                                        {none && (
                                            <button type="button" onClick={() => onOpen(c.channel)} className="relative rounded-2xl border border-dashed p-3 text-left text-[12.5px] font-semibold text-warning" style={{ background: "rgb(var(--surface))", borderColor: "rgb(var(--warning) / 0.6)" }}>
                                                Choose a template
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </Fragment>
                    );
                })}
            </div>
        </div>
    );
}

function ChannelCard({ c, total, running, busy, onOpen, onPause, onResume }: { c: Campaign; total: number; running: boolean; busy: boolean; onOpen: () => void; onPause: () => void; onResume: () => void }) {
    const status = c.total === 0 ? "Nobody to message" : c.status === "active" && running ? "Sending" : c.status === "completed" ? "Finished" : c.status === "draft" ? "Not started" : "Paused";
    return (
        <Card
            flat
            title={CHANNEL_LABEL[c.channel]}
            description={`${status} · ${c.name}`}
            actions={
                <>
                    {running && c.status === "active" && (
                        <Button size="sm" variant="ghost" icon={Pause} disabled={busy} onClick={onPause}>
                            Pause
                        </Button>
                    )}
                    {running && c.status === "paused" && (
                        <Button size="sm" variant="ghost" icon={Play} disabled={busy} onClick={onResume}>
                            Resume
                        </Button>
                    )}
                    <Button size="sm" variant="ghost" icon={PenLine} onClick={onOpen}>
                        Open editor
                    </Button>
                </>
            }
        >
            <p className={`mb-3 flex items-start gap-1.5 text-[12px] ${c.missing ? "text-warning" : "text-fg-3"}`}>
                {c.missing ? <AlertTriangle size={13} className="mt-[2px] shrink-0" /> : <CircleCheck size={13} className="mt-[2px] shrink-0 text-success" />}
                {c.missing ?? `${c.steps.length} message${c.steps.length === 1 ? "" : "s"} ready`}
            </p>
            {c.no_address > 0 && (
                <p className="mb-3 text-[12px] text-warning">
                    {c.no_address === total ? "None of these leads has" : `${c.no_address.toLocaleString()} of ${total.toLocaleString()} leads don't have`} {c.channel === "email" ? "an email address" : "a phone number"}, so {c.no_address === total ? `no ${CHANNEL_LABEL[c.channel]} goes out` : "they're left off this channel"}.
                </p>
            )}
            <StatRow
                bare
                items={[
                    { label: "Leads", value: c.total.toLocaleString() },
                    { label: "Waiting", value: c.waiting.toLocaleString() },
                    { label: "Replied", value: c.replied.toLocaleString() },
                    { label: "Opted out", value: c.unsubscribed.toLocaleString() },
                    { label: "Failed", value: c.failed.toLocaleString() },
                ]}
            />
        </Card>
    );
}

export function Overview({ data, busy, onOpen, onPause, onResume, onRules }: { data: Detail; busy: boolean; onOpen: (c: Channel) => void; onPause: (c: Channel) => void; onResume: (c: Channel) => void; onRules: (next: Required<Pick<Rules, "daily_limit" | "whatsapp_if_email_unopened">> & { whatsapp_start_day?: number }) => void }) {
    const o = data.outreach;
    const running = o.status === "active";
    const hasWa = o.channels.includes("whatsapp");
    const rules = { daily_limit: o.rules.daily_limit ?? 1, whatsapp_if_email_unopened: Boolean(o.rules.whatsapp_if_email_unopened) };
    return (
        <div className="space-y-4">
            <Timeline campaigns={data.campaigns} rules={o.rules} onOpen={onOpen} />
            <div className="grid gap-4 md:grid-cols-2">
                {data.campaigns.map((c) => (
                    <ChannelCard key={c.id} c={c} total={data.total} running={running} busy={busy} onOpen={() => onOpen(c.channel)} onPause={() => onPause(c.channel)} onResume={() => onResume(c.channel)} />
                ))}
            </div>
            <div className={hasWa ? "grid items-start gap-4 xl:grid-cols-2" : ""}>
            <Card flat className={hasWa ? undefined : "sp-rule"} title="Rules for the whole outreach" description="A reply or an opt-out on any channel always stops that person's follow-ups, and so does a teammate taking over. Each channel's sending days and hours are in its editor.">
                <div className="space-y-3">
                    <div className="divide-y divide-line">
                        <StepperRow title="Most messages one person gets from this outreach in a day" description="Counts email and WhatsApp together. 0 means no limit." value={rules.daily_limit} min={0} max={5} disabled={busy} onChange={(daily_limit) => onRules({ ...rules, daily_limit })} />
                        {hasWa && o.status === "draft" && <StepperRow title="WhatsApp starts on day" description="Day 1 is the day you press Start." value={o.rules.start_day?.whatsapp ?? 1} min={1} max={90} disabled={busy} onChange={(whatsapp_start_day) => onRules({ ...rules, whatsapp_start_day })} />}
                        {o.channels.length === 2 && <ToggleRow title="Send WhatsApp only while the email is unopened" description="Turns on open tracking for the emails. Some mail apps hide or fake opens, so treat this as a guide." checked={rules.whatsapp_if_email_unopened} onChange={(whatsapp_if_email_unopened) => onRules({ ...rules, whatsapp_if_email_unopened })} />}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                        <Badge tone="slate">When someone replies</Badge>
                        {o.channels.includes("email") && <Button size="sm" variant="ghost" href="/dashboard/email?tab=agents">Email AI agents</Button>}
                        {hasWa && <Button size="sm" variant="ghost" href="/dashboard/whatsapp/settings">WhatsApp AI replies and alerts</Button>}
                    </div>
                </div>
            </Card>
            {hasWa && <WhatsAppGoodPractice />}
            </div>
        </div>
    );
}
