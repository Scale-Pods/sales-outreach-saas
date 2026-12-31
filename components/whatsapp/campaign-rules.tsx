"use client";

import { useEffect, useState, type ReactNode } from "react";
import { CalendarClock, Clock, Gauge, Rabbit, Send, Shuffle, StretchHorizontal, Timer, Users } from "lucide-react";
import { Button, Checkbox, Field, Input, NumberStepper, Select, Toggle, ToggleRow, cx } from "@/components/saas/ui";
import type { AiSources, CampaignAi } from "@/lib/whatsapp/campaign-ai";
import { TimezonePicker } from "@/components/email/ui/TimezonePicker";
import { CountryHours, type CountryCount } from "@/components/whatsapp/country-hours";
import { DateField } from "@/components/whatsapp/date-field";
import { Hint } from "@/components/whatsapp/hint";
import { DayPicker, HourRange } from "@/components/whatsapp/step-timing";
import { campaignHours, clock, dateState, firstSendText, hoursText, validHours } from "@/components/whatsapp/schedule-text";
import { overnight, type CampaignSchedule } from "@/lib/whatsapp/country-hours";
import { DEFAULT_LIMIT, FAST, MAX_GAP, MAX_LIMIT, NATURAL, forecast, paceText, roundText, type Limit, type Pace } from "@/lib/whatsapp/pacing";
import { addDays, dateText, dayOfDate, localDate } from "@/lib/whatsapp/timing";
import { api, type EditorDraft, type NumberRow } from "@/components/whatsapp/campaign-editor";

const ACCENT = "#10B981";
const SPEEDS = [
    { mode: "random", icon: Shuffle, title: "Natural", detail: "A different wait each time", start: NATURAL },
    { mode: "fixed", icon: Timer, title: "Steady", detail: "The same wait each time", start: { mode: "fixed", every: 5 } },
    { mode: "spread", icon: StretchHorizontal, title: "Spread out", detail: "Evenly over the day", start: { mode: "spread" } },
    { mode: "fast", icon: Rabbit, title: "Fast", detail: "No wait", start: FAST },
] as const satisfies readonly { mode: Pace["mode"]; icon: unknown; title: string; detail: string; start: Pace }[];

/** The panel for the flow's sending node: when, how fast and how many, the number, replies, and what AI lines know. */
export function CampaignRules({ d, numbers, countries, people = 0, locked, onChange }: { d: EditorDraft; numbers: NumberRow[]; countries: CountryCount[]; /** how many leads would get the first message */ people?: number; locked: boolean; onChange: (p: Partial<EditorDraft>) => void }) {
    // a number that was disconnected since still shows, or there would be no way to pick another
    const gone = Boolean(numbers.length && d.connection_id && !numbers.some((n) => n.id === d.connection_id));
    const s = d.schedule;
    const set = (p: Partial<CampaignSchedule>) => onChange({ schedule: { ...s, ...p } });
    const pace = s.pace ?? FAST;
    const limit = s.limit ?? null;
    const hours = campaignHours(d);
    const today = localDate(d.timezone, new Date());
    // the next Monday that isn't today
    const monday = addDays(today, 7 - ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].indexOf(dayOfDate(today)));
    const start = s.start_date ?? null;
    const setLimit = (p: Partial<Limit> | null) => set(p ? { limit: { ...(limit ?? DEFAULT_LIMIT), ...p } } : { limit: null, ...(pace.mode === "spread" ? { pace: NATURAL } : {}) });
    const plan = forecast(pace, limit, hours);
    return (
        <fieldset disabled={locked} className="min-w-0 space-y-5">
            <div>
                <p className="text-[12px] font-medium text-fg-3">Campaign</p>
                <p className="text-[15px] font-semibold text-fg">When it may send</p>
            </div>
            <Summary d={d} people={people} locked={locked} />

            <Section title="Start" hint="Nothing goes out before this day. You still press Start on the campaign list.">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="First day">
                    <Pick on={!start} onClick={() => set({ start_date: null })}>
                        When I start it
                    </Pick>
                    <Pick on={start === monday} onClick={() => set({ start_date: monday })}>
                        Monday, {dateText(monday).slice(4)}
                    </Pick>
                    <DateField label="First day" placeholder="Pick a date" value={start && start !== monday ? start : null} active={Boolean(start && start !== monday)} min={today} disabled={locked} onChange={(date) => set({ start_date: date, ...(s.end_date && s.end_date < date ? { end_date: null } : {}) })} />
                </div>
                <div className="flex items-center gap-2 text-[12.5px] text-fg-3">
                    Last day
                    <DateField label="Last day" placeholder="No end" value={s.end_date ?? null} active={Boolean(s.end_date)} min={start && start > today ? start : today} disabled={locked} onChange={(end_date) => set({ end_date })} onClear={() => set({ end_date: null })} />
                    <Hint label="the last day">After this day nothing more goes out, even to leads who are halfway through.</Hint>
                </div>
            </Section>

            <Section title="Hours and days" hint={overnight(hours) ? `Hours past midnight belong to the day they begin on. Friday means Friday ${clock(hours.start)} to Saturday ${clock(hours.end)}.` : "Messages only go out between these times, on these days. For a night shift, pick an end that is earlier than the start."}>
                <HourRange start={d.send_window_start} end={d.send_window_end} disabled={locked} onChange={(p) => onChange({ ...(p.start ? { send_window_start: p.start } : {}), ...(p.end ? { send_window_end: p.end } : {}) })} />
                <DayPicker days={d.send_days} label="Sending days" disabled={locked} onChange={(send_days) => onChange({ send_days })} />
            </Section>

            <Section title="Time between messages" hint="How long to wait after one lead before writing to the next. A natural wait looks less like a machine.">
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Time between messages">
                    {SPEEDS.map(({ mode, icon: Icon, title, detail, start: first }) => {
                        const on = pace.mode === mode;
                        return (
                            <button
                                key={mode}
                                type="button"
                                aria-pressed={on}
                                onClick={() => !on && set({ pace: first, ...(mode === "spread" && !limit ? { limit: DEFAULT_LIMIT } : {}) })}
                                className={cx("flex items-start gap-2 rounded-xl border p-2.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50", !on && "hover:bg-tint/[0.04]")}
                                style={on ? { borderColor: ACCENT, background: `${ACCENT}14` } : { borderColor: "var(--line-strong)" }}
                            >
                                <Icon size={16} className={cx("mt-0.5 shrink-0", !on && "text-fg-3")} style={on ? { color: ACCENT } : undefined} />
                                <span className="min-w-0">
                                    <span className="block text-[12.5px] font-semibold text-fg">{title}</span>
                                    <span className="block text-[11.5px] leading-4 text-fg-3">{detail}</span>
                                </span>
                            </button>
                        );
                    })}
                </div>
                {pace.mode === "random" && (
                    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-2 text-[12.5px] text-fg-3 animate-in fade-in-0 duration-150">
                        <NumberStepper aria-label="Shortest wait in minutes" value={pace.min} min={1} max={MAX_GAP} disabled={locked} onChange={(min) => set({ pace: { mode: "random", min, max: Math.max(min, pace.max) } })} />
                        to
                        <NumberStepper aria-label="Longest wait in minutes" value={pace.max} min={1} max={MAX_GAP} disabled={locked} onChange={(max) => set({ pace: { mode: "random", max, min: Math.min(max, pace.min) } })} />
                        minutes
                    </div>
                )}
                {pace.mode === "fixed" && (
                    <div className="flex items-center gap-2 text-[12.5px] text-fg-3 animate-in fade-in-0 duration-150">
                        Every
                        <NumberStepper className="w-[150px]" aria-label="Wait in minutes" value={pace.every} min={1} max={MAX_GAP} disabled={locked} onChange={(every) => set({ pace: { mode: "fixed", every } })} />
                        {pace.every === 1 ? "minute" : "minutes"}
                    </div>
                )}
                {pace.mode === "spread" && limit && validHours(hours) && <p className="text-[12px] text-fg-3">{paceText(pace, limit, hours)}, worked out from the limit below.</p>}
            </Section>

            <Section
                title="Sending limit"
                hint={`The most this campaign sends. The rest waits for the next day or hour.${overnight(hours) ? " With hours through the night, a day is one night, from start to end." : ""} WhatsApp's own daily limit for your number always counts too.`}
                aside={<Toggle checked={Boolean(limit)} label="Sending limit" onChange={(v) => !locked && setLimit(v ? {} : null)} />}
            >
                {limit && (
                    <div className="space-y-2.5 animate-in fade-in-0 duration-150">
                        <div className="grid grid-cols-2 gap-2">
                            <NumberStepper aria-label="Most messages" value={limit.max} min={1} max={MAX_LIMIT} step={limit.max >= 100 ? 50 : 10} disabled={locked} onChange={(max) => setLimit({ max })} />
                            <Select
                                value={limit.per}
                                disabled={locked}
                                onChange={(e) => setLimit({ per: e.target.value })}
                                options={[
                                    { value: "day", label: "a day" },
                                    { value: "hour", label: "an hour" },
                                ]}
                                aria-label="A day or an hour"
                            />
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="What counts">
                            <span className="text-[12.5px] text-fg-3">Count</span>
                            <Pick on={limit.count === "sent"} onClick={() => setLimit({ count: "sent" })}>
                                Sent
                            </Pick>
                            <Pick on={limit.count === "delivered"} onClick={() => setLimit({ count: "delivered" })}>
                                Delivered
                            </Pick>
                            <Hint label="sent and delivered">Sent counts every message that goes out. Delivered counts only the ones that reach a phone, so a phone that is switched off doesn&apos;t use one up.</Hint>
                        </div>
                        {plan.limitUnreached && plan.perDay !== null && <p className="text-[12px] text-fg-3">With this wait only about {plan.perDay.toLocaleString()} go out a day, so the limit isn&apos;t reached.</p>}
                    </div>
                )}
            </Section>

            <div className="space-y-3 border-t pt-4" style={{ borderColor: "var(--line)" }}>
                <CountryHours schedule={s} campaign={d} countries={countries} locked={locked} onChange={(schedule) => onChange({ schedule })} />
                <div>
                    <p className="flex items-center gap-0.5 text-[12.5px] font-medium text-fg-2">
                        Time zone
                        <Hint label="the time zone">{s.lead_time ? "Used for leads whose place isn't known, and to count each day's limit." : "The clock these hours and dates are read on."}</Hint>
                    </p>
                    {/* a fieldset that is off also turns this button off */}
                    <TimezonePicker value={d.timezone} onValueChange={(timezone) => onChange({ timezone })} ariaLabel="Time zone" className="h-10 !text-[13px]" />
                </div>
            </div>
            {(numbers.length > 1 || gone) && (
                <Field label="Number" hint="Templates belong to one number, so the list shows this number's templates.">
                    <Select
                        value={d.connection_id ?? ""}
                        disabled={locked}
                        onChange={(e) => onChange({ connection_id: e.target.value || null })}
                        options={[
                            { value: "", label: `Default number (${numbers.find((n) => n.is_default)?.display_phone_number ?? "first live number"})` },
                            ...(gone ? [{ value: d.connection_id!, label: "The number chosen before", hint: "Not connected any more" }] : []),
                            ...numbers.map((n) => ({ value: n.id, label: n.display_phone_number || n.phone_number_id })),
                        ]}
                    />
                </Field>
            )}
            <ToggleRow title="Stop when they reply" description="The chat then goes on by hand or with AI replies." checked={d.stop_on_reply} onChange={(v) => !locked && onChange({ stop_on_reply: v })} />
            <AiKnowledge ai={d.ai} locked={locked} onChange={(ai) => onChange({ ai })} />
        </fieldset>
    );
}

/** What the settings below come to, in four short lines. */
function Summary({ d, people, locked }: { d: EditorDraft; people: number; locked: boolean }) {
    const hours = campaignHours(d);
    if (!validHours(hours) || !d.send_days.length) return <p className="glass-inset rounded-xl px-3 py-2.5 text-[12.5px] text-warning">Pick at least one day and two different times.</p>;
    const { pace = FAST, limit = null, lead_time } = d.schedule;
    const plan = forecast(pace, limit, hours);
    const first = firstSendText(d);
    const round = roundText(people, plan);
    const rows: [typeof Clock, ReactNode, string][] = [
        [CalendarClock, locked ? (dateState(d) ?? "Running now") : lead_time && !d.schedule.start_date ? "Starts right away, for each lead when it's time where they are" : first ? `First message ${first}${lead_time ? ", their time" : ""}` : "First message as soon as you start", "First message"],
        [Clock, `${hoursText(hours)}${lead_time ? ", their time" : ""}`, "Hours"],
        [Gauge, paceText(pace, limit, hours), "Speed"],
        [Send, plan.perDay === null ? "As many a day as WhatsApp allows" : `${limit && !plan.limitUnreached && limit.per === "day" ? "Up to" : "About"} ${plan.perDay.toLocaleString()} a day`, "Messages a day"],
    ];
    if (round) rows.push([Users, `${people === 1 ? "1 lead gets" : `All ${people.toLocaleString()} leads get`} the first message in ${plan.perDay === null ? "" : "about "}${round}`, "Time to reach everyone"]);
    return (
        <ul className="glass-inset space-y-1.5 rounded-xl px-3 py-2.5" aria-label="What this comes to">
            {rows.map(([Icon, text, label]) => (
                <li key={label} className="flex items-start gap-2 text-[12.5px] leading-[18px] text-fg-2">
                    <Icon size={14} className="mt-[2px] shrink-0" style={{ color: ACCENT }} aria-hidden />
                    <span className="min-w-0">{text}</span>
                </li>
            ))}
        </ul>
    );
}

function Section({ title, hint, aside, children }: { title: string; hint: string; aside?: ReactNode; children: ReactNode }) {
    return (
        <section className="space-y-2.5 border-t pt-4" style={{ borderColor: "var(--line)" }}>
            <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-0.5 text-[13px] font-semibold text-fg">
                    {title}
                    <Hint label={title.toLowerCase()}>{hint}</Hint>
                </p>
                {aside}
            </div>
            {children}
        </section>
    );
}

/** One of a few choices on a line. */
function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button type="button" aria-pressed={on} onClick={onClick} className={cx("inline-flex h-8 items-center whitespace-nowrap rounded-lg border px-2.5 text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50", on ? "text-fg" : "text-fg-2 hover:bg-tint/[0.05] hover:text-fg")} style={on ? { borderColor: ACCENT, background: `${ACCENT}14` } : { borderColor: "var(--line-strong)" }}>
            {children}
        </button>
    );
}

/** The knowledge AI-written variables use in this campaign: the WhatsApp one, an agent's, or none. */
function AiKnowledge({ ai, locked, onChange }: { ai: CampaignAi; locked: boolean; onChange: (ai: CampaignAi) => void }) {
    const [sources, setSources] = useState<AiSources | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        api<AiSources>("/api/whatsapp/campaigns/ai-sources")
            .then(setSources)
            .catch(() => setFailed(true));
    }, []);
    const value = ai.source === "agent" && ai.agent_id ? `agent:${ai.agent_id}` : ai.source === "agent" ? "whatsapp" : ai.source;
    const agent = sources?.agents.find((a) => a.id === ai.agent_id);
    const files = ai.source === "none" ? [] : ai.source === "agent" ? (agent?.files ?? []) : (sources?.whatsapp.files ?? []);
    const chosen = (id: string) => !ai.file_ids || ai.file_ids.includes(id);
    const toggle = (id: string, on: boolean) => {
        const next = files.map((f) => f.id).filter((x) => (x === id ? on : chosen(x)));
        onChange({ ...ai, file_ids: next.length === files.length ? null : next });
    };
    const about = sources?.whatsapp;
    const nothing = Boolean(about && value === "whatsapp" && !about.brief && !about.faqs && !about.files.length);
    return (
        <div id="ai-knowledge" className="space-y-3 border-t pt-4" style={{ borderColor: "var(--line)" }}>
            <div>
                <p className="text-[13px] font-semibold text-fg">What the AI knows</p>
                <p className="text-[12px] text-fg-3">For the variables you leave to the AI, which also reads the lead&apos;s own data. An agent you pick here also answers this campaign&apos;s replies.</p>
            </div>
            <Select
                value={value}
                disabled={locked}
                onChange={(e) => {
                    const v: string = e.target.value;
                    onChange({ ...ai, file_ids: null, ...(v.startsWith("agent:") ? { source: "agent" as const, agent_id: v.slice(6) } : { source: v as "whatsapp" | "none", agent_id: null }) });
                }}
                options={[
                    { value: "whatsapp", label: "WhatsApp knowledge base", hint: about ? [about.brief ? "company overview" : "", about.faqs ? `${about.faqs} FAQs` : "", about.files.length ? `${about.files.length} documents` : ""].filter(Boolean).join(", ") || "Empty for now" : undefined },
                    ...(sources?.agents ?? []).map((a) => ({ value: `agent:${a.id}`, label: `Agent: ${a.name}`, hint: `Its writing rules${a.files.length ? ` and ${a.files.length} document${a.files.length === 1 ? "" : "s"}` : ""}` })),
                    ...(ai.source === "agent" && ai.agent_id && sources && !agent ? [{ value, label: "An agent that was deleted", hint: "The WhatsApp knowledge base is used instead" }] : []),
                    { value: "none", label: "Only the lead's data" },
                ]}
                aria-label="Knowledge for AI lines"
            />
            {failed && <p className="text-[12px] text-warning">The list of agents and documents couldn&apos;t be loaded.</p>}
            {nothing && <p className="text-[12px] text-warning">This knowledge base is empty, so the AI only has the lead&apos;s data and your example. Add your company details in WhatsApp settings.</p>}
            {files.length > 0 && (
                <div className="space-y-2">
                    {files.map((f) => (
                        <Checkbox key={f.id} checked={chosen(f.id)} disabled={locked} onChange={(on) => toggle(f.id, on)} label={f.name} />
                    ))}
                </div>
            )}
            <Field label="Tone">
                <Input value={ai.tone} maxLength={120} placeholder="Like warm and direct. Empty uses your usual tone" onChange={(e) => onChange({ ...ai, tone: e.target.value })} />
            </Field>
        </div>
    );
}
