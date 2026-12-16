"use client";

import { useEffect, useMemo } from "react";
import { CalendarDays, Check, Clock, Lock, Plus, Trash2 } from "lucide-react";
import { PLAN_LIMITS, TIERS } from "@/lib/platform/plan-limits";
import { Button, Field, NumberStepper, Select, TimeSelect, toast, cx } from "@/components/saas/ui";

export type CallSchedule = {
    timezone: string;
    days: string[];
    windowStart: string;
    windowEnd: string;
    calls: { gapDays: number; time: string | null }[];
};

export const DAY_LABELS: [string, string][] = [
    ["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"],
];

export function defaultSchedule(maxCalls = 3): CallSchedule {
    const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "UTC";
    const calls = [
        { gapDays: 0, time: null },
        { gapDays: 2, time: "15:00" },
        { gapDays: 3, time: "11:00" },
        { gapDays: 4, time: "16:00" },
        { gapDays: 5, time: "11:00" },
        { gapDays: 7, time: "15:00" },
    ].slice(0, Math.max(1, Math.min(maxCalls, 3)));
    return { timezone: tz, days: ["mon", "tue", "wed", "thu", "fri"], windowStart: "10:00", windowEnd: "18:00", calls };
}

const TIMEZONES = (() => {
    try {
        const list = (Intl as any).supportedValuesOf?.("timeZone") as string[] | undefined;
        if (list?.length) return list;
    } catch {
        /* older browsers */
    }
    return ["UTC", "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney"];
})();

export function scheduleSummary(s: CallSchedule) {
    const days = DAY_LABELS.filter(([d]) => s.days?.includes(d)).map(([, l]) => l);
    const dayText = days.length === 7 ? "Every day" : days.length === 5 && !s.days.includes("sat") && !s.days.includes("sun") ? "Mon–Fri" : days.join(", ");
    return `${s.calls.length} call${s.calls.length === 1 ? "" : "s"} · ${dayText} · ${s.windowStart}–${s.windowEnd} (${s.timezone})`;
}

/** Squeezes a sequence into the plan: at most maxCalls calls, the last one before day maxDays (days are counted from the lead being added). */
export function fitSchedule(v: CallSchedule, maxCalls: number, maxDays: number): CallSchedule {
    let left = Math.max(0, maxDays - 1);
    const calls = v.calls.slice(0, Math.max(1, maxCalls)).map((c) => {
        const gapDays = Math.min(Math.max(0, Math.floor(c.gapDays || 0)), left);
        left -= gapDays;
        return { ...c, gapDays };
    });
    const same = calls.length === v.calls.length && calls.every((c, i) => c.gapDays === v.calls[i].gapDays);
    return same ? v : { ...v, calls };
}

/** Lets the user choose preferred days, calling hours, and for each call the gap after the previous call and its time. */
export function ScheduleEditor({ value, onChange, maxCalls, maxDays }: { value: CallSchedule; onChange: (v: CallSchedule) => void; maxCalls: number; maxDays: number }) {
    const set = (p: Partial<CallSchedule>) => onChange({ ...value, ...p });
    const setCall = (i: number, p: Partial<CallSchedule["calls"][number]>) => {
        const next = value.calls.map((c, j) => (j === i ? { ...c, ...p } : c));
        // a gap can never push the last call past the plan's window: it stops at what is left
        onChange(fitSchedule({ ...value, calls: next }, maxCalls, maxDays));
    };
    const toggleDay = (d: string) => set({ days: value.days.includes(d) ? value.days.filter((x) => x !== d) : [...value.days, d] });

    const timeline = useMemo(() => {
        let day = 0;
        return value.calls.map((c, i) => {
            day += i === 0 ? Math.max(0, c.gapDays) : Math.max(0, c.gapDays);
            return day;
        });
    }, [value.calls]);
    const lastDay = timeline[timeline.length - 1] ?? 0;
    const tooLong = lastDay >= maxDays;
    const daysLeft = Math.max(0, maxDays - 1 - lastDay);
    const atCallLimit = value.calls.length >= maxCalls;
    const atDayLimit = !atCallLimit && daysLeft === 0 && value.calls.length > 0 && maxDays - 1 > 0;
    const atLimit = atCallLimit || atDayLimit;

    // an older schedule that no longer fits the plan is brought back inside it
    useEffect(() => {
        const fitted = fitSchedule(value, maxCalls, maxDays);
        if (fitted !== value) onChange(fitted);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [maxCalls, maxDays, value.calls.length, lastDay]);

    const dayPreset = (days: string[]) => set({ days });
    const tzOptions = (TIMEZONES.includes(value.timezone) ? TIMEZONES : [value.timezone, ...TIMEZONES]).map((t) => ({ value: t, label: t.replace(/_/g, " ") }));
    const badWindow = value.windowStart >= value.windowEnd;

    return (
        <div className="space-y-6">
            {/* when calls may happen */}
            <div className="glass-inset rounded-2xl p-4">
                <p className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
                    <Clock size={15} className="text-[#A78BFA]" /> Calling hours
                </p>
                <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Timezone" hint="Calling hours are in this timezone.">
                        <Select value={value.timezone} onChange={(e) => set({ timezone: e.target.value })} options={tzOptions} />
                    </Field>
                    <Field label="From">
                        <TimeSelect value={value.windowStart} onChange={(v) => set({ windowStart: v })} />
                    </Field>
                    <Field label="Until">
                        <TimeSelect value={value.windowEnd} onChange={(v) => set({ windowEnd: v })} />
                    </Field>
                </div>
                {badWindow && <p className="mt-2 text-[12px] text-danger">“Until” must be later than “From”.</p>}

                <div className="mt-5">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[12.5px] font-semibold text-fg">Preferred calling days</p>
                        <div className="flex gap-1.5">
                            {[
                                ["Weekdays", ["mon", "tue", "wed", "thu", "fri"]],
                                ["Every day", DAY_LABELS.map(([d]) => d)],
                                ["Mon–Sat", ["mon", "tue", "wed", "thu", "fri", "sat"]],
                            ].map(([l, d]) => (
                                <button key={l as string} type="button" onClick={() => dayPreset(d as string[])} className="rounded-md px-2 py-1 text-[11.5px] font-medium text-fg-2 hover:bg-tint/[0.06] hover:text-fg">
                                    {l as string}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="grid grid-cols-7 gap-1.5">
                        {DAY_LABELS.map(([d, l]) => {
                            const on = value.days.includes(d);
                            return (
                                <button
                                    key={d}
                                    type="button"
                                    aria-pressed={on}
                                    onClick={() => toggleDay(d)}
                                    className={cx("flex h-10 items-center justify-center gap-1 rounded-lg text-[12.5px] font-semibold transition-colors")}
                                    style={on ? { background: "rgba(167,139,250,0.18)", border: "1px solid rgba(167,139,250,0.55)", color: "rgb(var(--fg))" } : { background: "rgb(var(--tint) / 0.03)", border: "1px solid var(--line)", color: "var(--text-3)" }}
                                >
                                    {on && <Check size={12} />} {l}
                                </button>
                            );
                        })}
                    </div>
                    <p className="mt-1.5 text-[11.5px]" style={{ color: "var(--text-3)" }}>
                        {value.days.length === 0 ? <span className="text-danger">Pick at least one day.</span> : "A call that falls on another day moves to the next preferred day."}
                    </p>
                </div>
            </div>

            {/* the call sequence */}
            <div>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                        <CalendarDays size={15} className="text-[#A78BFA]" /> Calls per lead
                    </p>
                    <span className="text-[11.5px]" style={{ color: "var(--text-3)" }}>
                        Up to {maxCalls} calls within {maxDays} days ({daysLeft} day{daysLeft === 1 ? "" : "s"} left in your window). Every call counts towards your plan’s calls.
                    </span>
                </div>

                <ol className="relative space-y-3 border-l pl-5" style={{ borderColor: "rgba(167,139,250,0.3)" }}>
                    {value.calls.map((c, i) => (
                        <li key={i} className="relative">
                            <span className="absolute -left-[31px] top-4 flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ background: "#1D5BD6" }}>
                                {i + 1}
                            </span>
                            <div className="glass-inset rounded-xl p-3.5">
                                <div className="mb-3 flex items-center justify-between gap-2">
                                    <p className="text-[13px] font-semibold text-fg">
                                        Call {i + 1} <span className="font-normal text-fg-3">· day {timeline[i]}</span>
                                    </p>
                                    {value.calls.length > 1 && (
                                        <button type="button" onClick={() => set({ calls: value.calls.filter((_, j) => j !== i) })} className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-fg-3 hover:bg-red-500/10 hover:text-danger" aria-label={`Remove call ${i + 1}`}>
                                            <Trash2 size={12} /> Remove
                                        </button>
                                    )}
                                </div>
                                <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)_150px]">
                                    <Field label={i === 0 ? "Days after the lead is added" : `Days after call ${i}`}>
                                        <NumberStepper value={c.gapDays} min={0} max={Math.max(0, c.gapDays + daysLeft)} onChange={(v) => setCall(i, { gapDays: v })} suffix={c.gapDays === 1 ? "day" : "days"} />
                                    </Field>
                                    <Field label="When">
                                        <Select
                                            value={c.time ? "at" : "asap"}
                                            onChange={(e) => setCall(i, { time: e.target.value === "at" ? c.time || value.windowStart : null })}
                                            options={[
                                                { value: "asap", label: i === 0 && c.gapDays === 0 ? "Right away" : "As soon as calling hours start", hint: i === 0 && c.gapDays === 0 ? "Within seconds of upload, inside calling hours" : "First free line in the calling window" },
                                                { value: "at", label: "At a set time", hint: "Pick the exact time below" },
                                            ]}
                                        />
                                    </Field>
                                    <Field label="Time">
                                        {c.time ? <TimeSelect value={c.time} onChange={(v) => setCall(i, { time: v })} /> : <div className="sp-input flex h-10 items-center text-[12.5px] text-fg-3">Automatic</div>}
                                    </Field>
                                </div>
                            </div>
                        </li>
                    ))}
                </ol>

                {atLimit && (
                    <div className="mt-3 rounded-xl border p-3.5" style={{ borderColor: "rgba(167,139,250,0.4)", background: "rgba(167,139,250,0.08)" }}>
                        <p className="flex items-center gap-2 text-[12.5px] font-semibold text-fg">
                            <Lock size={13} className="text-[#A78BFA]" /> {atCallLimit ? `Your plan allows ${maxCalls} calls per lead` : `Your plan's ${maxDays}-day follow-up window is used up`}
                        </p>
                        <p className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>
                            {atCallLimit ? `You have used all ${maxCalls}.` : `Call ${value.calls.length} is on day ${lastDay}, the last day of the window.`} Higher plans allow longer follow-up sequences:
                        </p>
                        <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {TIERS.map((t) => {
                                const l = PLAN_LIMITS[t];
                                const here = l.callsPerLead === maxCalls && l.followUpDays === maxDays;
                                return (
                                    <div key={t} className="rounded-lg border px-2.5 py-2 text-[11.5px]" style={{ borderColor: here ? "rgba(167,139,250,0.6)" : "var(--line)", background: "rgb(var(--tint) / 0.03)" }}>
                                        <p className="font-semibold capitalize text-fg">{t === "growth" ? "Growth" : t}{here ? " (yours)" : ""}</p>
                                        <p style={{ color: "var(--text-3)" }}>{l.callsPerLead} calls over {l.followUpDays} days</p>
                                    </div>
                                );
                            })}
                        </div>
                        <a href="/dashboard/billing" className="mt-2.5 inline-block text-[12px] font-semibold text-[#A78BFA] hover:underline">
                            See plans and upgrade
                        </a>
                    </div>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <Button size="sm" variant="secondary" icon={atLimit ? Lock : Plus} aria-disabled={atLimit} onClick={() => { if (atLimit) { toast(atCallLimit ? `Your plan allows ${maxCalls} calls per lead.` : `Your ${maxDays}-day follow-up window is used up.`, { tone: "info", description: "See the plans below, or shorten the gaps between calls." }); return; } set({ calls: [...value.calls, { gapDays: Math.min(2, daysLeft), time: null }] }); }}>
                        {atLimit ? "Limit reached" : `Add call ${value.calls.length + 1}`}
                    </Button>
                    <span className="text-[11.5px]" style={{ color: tooLong ? "rgb(var(--danger))" : "var(--text-3)" }}>
                        {`Sequence length: ${lastDay + 1} day${lastDay ? "s" : ""} of ${maxDays}`}
                    </span>
                </div>
            </div>
        </div>
    );
}
