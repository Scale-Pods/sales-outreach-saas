"use client";

import { CalendarClock, CalendarDays, Clock, TriangleAlert } from "lucide-react";
import { Button, NumberStepper, TimeSelect, cx } from "@/components/saas/ui";
import { DateTimePicker } from "@/components/email/ui/DateTimePicker";
import { Hint } from "@/components/whatsapp/hint";
import { WEEK, type Hours } from "@/lib/whatsapp/country-hours";
import { momentText, whenAllowed, type StepTiming } from "@/lib/whatsapp/timing";

const MODES = [
    { value: "relative", label: "After a wait", icon: Clock },
    { value: "window", label: "Set days", icon: CalendarDays },
    { value: "exact", label: "On a date", icon: CalendarClock },
] as const;

/** Days as buttons. */
export function DayPicker({ days, onChange, label, disabled }: { days: string[]; onChange: (days: (typeof WEEK)[number][]) => void; label: string; disabled?: boolean }) {
    return (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
            {WEEK.map((day) => {
                const on = days.includes(day);
                return (
                    <Button key={day} size="sm" variant={on ? "primary" : "ghost"} aria-pressed={on} disabled={disabled} onClick={() => onChange(WEEK.filter((x) => (x === day ? !on : days.includes(x))))}>
                        {day[0].toUpperCase() + day.slice(1)}
                    </Button>
                );
            })}
        </div>
    );
}

/** From and until, picked from a list; an end before the start runs into the next day. */
export function HourRange({ start, end, onChange, disabled }: { start: string; end: string; onChange: (p: { start?: string; end?: string }) => void; disabled?: boolean }) {
    return (
        <div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 text-[12.5px] text-fg-3">
                <TimeSelect value={start} disabled={disabled} onChange={(v) => onChange({ start: v })} />
                to
                <TimeSelect value={end} disabled={disabled} onChange={(v) => onChange({ end: v })} />
            </div>
            {start > end && <p className="mt-1.5 text-[12px] text-fg-3">Runs through the night and ends the next day.</p>}
            {start === end && <p className="mt-1.5 text-[12px] text-warning">Pick two different times.</p>}
        </div>
    );
}

/** When a message after the first goes out: after a wait, on chosen days and hours, or at one moment. */
export function StepTimingEditor({ timing, index, hours, zone, start, locked, problem, onChange }: { timing: StepTiming; index: number; /** the campaign's */ hours: Hours; zone: string; start?: string | null; locked: boolean; problem?: string | null; onChange: (p: Partial<StepTiming>) => void }) {
    const mode = timing.schedule_mode ?? "relative";
    const pick = (m: (typeof MODES)[number]["value"]) => {
        if (m === mode) return;
        onChange({
            schedule_mode: m,
            ...(m === "window" && !timing.window_start ? { allowed_days: hours.days, window_start: hours.start, window_end: hours.end } : {}),
            ...(mode === "exact" && !timing.delay_days && !timing.delay_hours ? { delay_days: 2, delay_hours: 0 } : {}),
        });
    };
    const exact = mode === "exact" && timing.exact_send_at ? new Date(timing.exact_send_at) : null;
    // a time outside the sending hours moves to when they open
    const real = exact ? whenAllowed({ hours, step: timing, zones: [zone], start, now: exact }).next : null;
    return (
        <fieldset disabled={locked} className="glass-inset min-w-0 space-y-3 rounded-xl p-3">
            <div className="flex items-center gap-0.5">
                <p className="text-[13px] font-semibold text-fg">When it goes out</p>
                <Hint label="when it goes out">Counted from step {index}. Whatever you pick, it only goes out inside the campaign&apos;s sending hours.</Hint>
            </div>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="When it goes out">
                {MODES.map(({ value, label, icon: Icon }) => (
                    <button
                        key={value}
                        type="button"
                        aria-pressed={mode === value}
                        onClick={() => pick(value)}
                        className={cx("flex flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[12px] font-medium transition-all duration-150", mode === value ? "text-fg" : "text-fg-3 hover:text-fg")}
                        style={mode === value ? { borderColor: "#10B981", background: "#10B98114" } : { borderColor: "var(--line-strong)" }}
                    >
                        <Icon size={15} style={mode === value ? { color: "#10B981" } : undefined} />
                        {label}
                    </button>
                ))}
            </div>
            {mode !== "exact" && (
                <div className="grid grid-cols-2 gap-2">
                    <NumberStepper value={timing.delay_days ?? 0} min={0} max={60} suffix={timing.delay_days === 1 ? "day" : "days"} disabled={locked} aria-label={`Days to wait before step ${index + 1}, in the panel`} onChange={(delay_days) => onChange({ delay_days })} />
                    <NumberStepper value={timing.delay_hours ?? 0} min={0} max={23} suffix={timing.delay_hours === 1 ? "hour" : "hours"} disabled={locked} aria-label={`Hours to wait before step ${index + 1}, in the panel`} onChange={(delay_hours) => onChange({ delay_hours })} />
                </div>
            )}
            {mode === "window" && (
                <div className="space-y-2.5 animate-in fade-in-0 duration-150">
                    <p className="text-[12px] text-fg-3">Then on the next of these days:</p>
                    <DayPicker days={timing.allowed_days ?? []} label={`Days for step ${index + 1}`} disabled={locked} onChange={(allowed_days) => onChange({ allowed_days })} />
                    <HourRange start={(timing.window_start ?? hours.start).slice(0, 5)} end={(timing.window_end ?? hours.end).slice(0, 5)} disabled={locked} onChange={(p) => onChange({ ...(p.start ? { window_start: p.start } : {}), ...(p.end ? { window_end: p.end } : {}) })} />
                </div>
            )}
            {mode === "exact" && (
                <div className="space-y-2 animate-in fade-in-0 duration-150">
                    <DateTimePicker className="[&_button]:!w-full" value={timing.exact_send_at ?? null} onValueChange={(exact_send_at: string | null) => onChange({ exact_send_at })} timeZone={zone} placeholder="Pick a date and time" />
                    {exact && real && real > exact && <p className="text-[12px] text-fg-3">That&apos;s outside the sending hours, so it goes out {momentText(real, zone)}.</p>}
                </div>
            )}
            {problem && (
                <p className="flex items-start gap-1.5 text-[12px] text-warning">
                    <TriangleAlert size={13} className="mt-[1px] shrink-0" /> {problem}
                </p>
            )}
        </fieldset>
    );
}
