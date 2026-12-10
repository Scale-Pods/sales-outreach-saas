"use client";

import * as React from "react";
import { format } from "date-fns";
import { CalendarDays, Check, ChevronDown } from "lucide-react";
import type { DateRange } from "react-day-picker";
import { cn } from "@/lib/utils";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DEFAULT_RANGE, RANGE_PRESETS, rangeBounds, rangeQuery, type DateRangeValue } from "@/lib/date-range";

// one selection for the whole app while the tab is open; a reload goes back to the last 7 days
let current: DateRangeValue = DEFAULT_RANGE;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export function setDateRange(v: DateRangeValue) {
    current = v;
    listeners.forEach((l) => l());
}

/** The selected range and the query string to send to the API. */
export function useDateRange() {
    const value = React.useSyncExternalStore(subscribe, () => current, () => DEFAULT_RANGE);
    return { value, query: rangeQuery(value) };
}

export function DateRangePicker({ className, align = "end" }: { className?: string; align?: "start" | "center" | "end" }) {
    const { value } = useDateRange();
    const [open, setOpen] = React.useState(false);
    const [draft, setDraft] = React.useState<DateRange | undefined>();

    const onOpen = (o: boolean) => {
        setOpen(o);
        if (!o) return;
        const b = rangeBounds(value);
        setDraft(b.from ? { from: b.from, to: b.to ?? b.from } : undefined);
    };
    const choose = (v: DateRangeValue) => {
        setDateRange(v);
        setOpen(false);
    };

    let label = RANGE_PRESETS.find((p) => p.id === value.preset)?.label ?? "";
    if (value.preset === "custom") {
        const b = rangeBounds(value);
        if (b.from && b.to) label = value.from === value.to ? format(b.from, "d MMM yyyy") : `${format(b.from, "d MMM yy")} – ${format(b.to, "d MMM yy")}`;
    }

    return (
        <Popover open={open} onOpenChange={onOpen}>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    aria-label="Date range"
                    className={cn("inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-line bg-surface px-3 text-[12.5px] font-medium text-fg transition-colors hover:bg-tint/[0.05]", className)}
                >
                    <CalendarDays className="h-3.5 w-3.5 text-brand" />
                    <span>{label}</span>
                    <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                </button>
            </PopoverTrigger>
            <PopoverContent align={align} sideOffset={6} collisionPadding={8} className="z-[320] flex w-auto max-w-[calc(100vw-16px)] flex-col overflow-y-auto rounded-xl border border-line bg-surface p-0 sm:flex-row max-h-[var(--radix-popover-content-available-height)]">
                <div className="flex shrink-0 flex-row flex-wrap gap-0.5 border-b border-line p-2 sm:w-[150px] sm:flex-col sm:flex-nowrap sm:border-b-0 sm:border-r">
                    {RANGE_PRESETS.map((p) => (
                        <button
                            key={p.id}
                            type="button"
                            onClick={() => choose({ preset: p.id })}
                            className={cn(
                                "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition-colors",
                                value.preset === p.id ? "bg-brand/10 font-semibold text-brand" : "text-fg-2 hover:bg-tint/[0.05] hover:text-fg",
                            )}
                        >
                            {p.label}
                            {value.preset === p.id && <Check className="h-3.5 w-3.5" />}
                        </button>
                    ))}
                </div>
                <div>
                    <p className="px-3 pt-3 text-[12px] font-semibold text-fg">Custom range</p>
                    <Calendar mode="range" defaultMonth={draft?.from} selected={draft} onSelect={setDraft} numberOfMonths={1} disabled={{ after: new Date() }} />
                    <div className="flex items-center justify-between gap-3 border-t border-line px-3 py-2.5">
                        <span className="text-[11.5px] text-fg-2">
                            {draft?.from ? `${format(draft.from, "d MMM yy")} – ${format(draft.to ?? draft.from, "d MMM yy")}` : "Pick a start and end day"}
                        </span>
                        <button
                            type="button"
                            disabled={!draft?.from}
                            onClick={() => draft?.from && choose({ preset: "custom", from: format(draft.from, "yyyy-MM-dd"), to: format(draft.to ?? draft.from, "yyyy-MM-dd") })}
                            className="rounded-md bg-brand px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40"
                        >
                            Apply
                        </button>
                    </div>
                </div>
            </PopoverContent>
        </Popover>
    );
}
