"use client";

import { useState } from "react";
import { CalendarDays, X } from "lucide-react";
import * as P from "@radix-ui/react-popover";
import { Calendar } from "@/components/ui/calendar";
import { twMerge } from "tailwind-merge";
import { cx } from "@/components/saas/ui";
import { dateText } from "@/lib/whatsapp/timing";

// the calendar works with the browser's own days; only the day, month and year are used
const toDay = (date: string) => new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
const toText = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** A date picked from a calendar ("2026-12-28"), never typed. */
export function DateField({ value, onChange, min, placeholder, label, onClear, disabled, active, className }: { value: string | null; onChange: (date: string) => void; /** earliest day that can be picked */ min?: string; placeholder: string; label: string; onClear?: () => void; disabled?: boolean; /** drawn as the chosen one of several buttons */ active?: boolean; className?: string }) {
    const [open, setOpen] = useState(false);
    return (
        <span className={twMerge("inline-flex items-center gap-1", className?.includes("w-full") && "flex w-full")}>
            <P.Root open={open} onOpenChange={setOpen}>
                <P.Trigger asChild>
                    <button
                        type="button"
                        disabled={disabled}
                        aria-label={value ? `${label}: ${dateText(value)}` : label}
                        aria-pressed={active}
                        className={twMerge(cx("inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[12.5px] font-medium transition-colors disabled:opacity-50", active ? "text-fg" : "text-fg-2 hover:bg-tint/[0.05] hover:text-fg"), className)}
                        style={active ? { borderColor: "#10B981", background: "#10B98114" } : { borderColor: "var(--line-strong)" }}
                    >
                        <CalendarDays size={14} /> {value ? dateText(value) : placeholder}
                    </button>
                </P.Trigger>
                <P.Portal>
                    <P.Content align="start" sideOffset={6} collisionPadding={12} className="z-[1000] rounded-xl border shadow-2xl" style={{ background: "rgb(var(--surface))", borderColor: "var(--line-strong)" }}>
                        <Calendar
                            mode="single"
                            weekStartsOn={1}
                            selected={value ? toDay(value) : undefined}
                            defaultMonth={value ? toDay(value) : min ? toDay(min) : undefined}
                            disabled={min ? { before: toDay(min) } : undefined}
                            onSelect={(d) => {
                                if (d) onChange(toText(d));
                                setOpen(false);
                            }}
                        />
                    </P.Content>
                </P.Portal>
            </P.Root>
            {onClear && value && !disabled && (
                <button type="button" onClick={onClear} aria-label={`Remove ${label.toLowerCase()}`} className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-3 transition-colors hover:bg-tint/[0.07] hover:text-fg">
                    <X size={14} />
                </button>
            )}
        </span>
    );
}
