"use client"

import { ChevronLeft, ChevronRight } from "lucide-react"
import * as React from "react"
import { DayPicker } from "react-day-picker"

import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"

export type CalendarProps = React.ComponentProps<typeof DayPicker>

function Calendar({
    className,
    classNames,
    showOutsideDays = true,
    ...props
}: CalendarProps) {
    const defaultClassNames = {
        months: "relative flex flex-col sm:flex-row gap-[16px]",
        month: "w-full",
        caption: "relative flex h-[32px] items-center justify-center mx-[32px] mb-[4px]",
        caption_label: "text-[13px] font-semibold text-fg",
        nav: "absolute top-0 flex w-full justify-between",
        nav_button: cn(
            buttonVariants({ variant: "ghost" }),
            "!h-[28px] !w-[28px] !p-0 !min-w-0 text-fg-3 hover:text-fg hover:bg-tint/[0.06]",
        ),
        nav_button_previous: "",
        nav_button_next: "",
        table: "border-collapse",
        head_row: "flex",
        head_cell: "w-[32px] h-[32px] p-0 text-[11px] font-medium text-fg-3 flex items-center justify-center",
        row: "flex mt-[4px]",
        cell: "w-[32px] h-[32px] p-0 text-center text-[12px] relative",
        day: cn(
            buttonVariants({ variant: "ghost" }),
            "!h-[32px] !w-[32px] !p-0 !min-w-0 font-normal rounded-[8px] text-[12px] text-fg hover:bg-tint/[0.06] hover:text-fg aria-selected:opacity-100",
        ),
        day_today: "text-brand font-bold",
        day_selected: "bg-brand !text-white font-semibold hover:bg-brand hover:!text-white",
        day_range_start: "rounded-e-none",
        day_range_end: "rounded-s-none",
        day_range_middle: "rounded-none bg-brand/15 text-fg",
        day_outside: "text-fg-3",
        day_disabled: "text-fg-3 line-through opacity-50",
        day_hidden: "invisible",
    }

    const mergedClassNames: typeof defaultClassNames = Object.keys(defaultClassNames).reduce(
        (acc, key) => ({
            ...acc,
            [key]: classNames?.[key as keyof typeof classNames]
                ? cn(
                    defaultClassNames[key as keyof typeof defaultClassNames],
                    classNames[key as keyof typeof classNames],
                )
                : defaultClassNames[key as keyof typeof defaultClassNames],
        }),
        {} as typeof defaultClassNames,
    )

    return (
        <DayPicker
            showOutsideDays={showOutsideDays}
            className={cn("p-3", className)}
            classNames={mergedClassNames}
            components={{
                IconLeft: () => <ChevronLeft size={16} strokeWidth={2} />,
                IconRight: () => <ChevronRight size={16} strokeWidth={2} />,
            }}
            {...props}
        />
    )
}
Calendar.displayName = "Calendar"

export { Calendar }
