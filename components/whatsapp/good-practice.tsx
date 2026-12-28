"use client";

import { ChevronDown, Lightbulb } from "lucide-react";

const TIPS = [
    "Start small, around 20 to 50 new people a day, and grow while the number's quality rating stays High.",
    "Write to people the message fits, and say in the first line who you are and why you're writing to them.",
    "Keep it short, with one easy question.",
    "Give an easy way out, like “Reply STOP to opt out”. STOP always stops their messages.",
    "Keep follow-ups to one or two, a few days apart.",
];

/** Advice for first messages on WhatsApp. It informs and never blocks a send. */
export function WhatsAppGoodPractice({ className = "" }: { className?: string }) {
    return (
        <details className={`group rounded-xl border px-3.5 py-2.5 ${className}`} style={{ borderColor: "var(--line)" }}>
            <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] text-fg-2 [&::-webkit-details-marker]:hidden">
                <Lightbulb size={14} className="shrink-0 text-amber-500" />
                <span className="font-medium">Good practice for first messages</span>
                <ChevronDown size={14} className="ml-auto shrink-0 text-fg-3 transition-transform group-open:rotate-180" />
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-fg-3">
                {TIPS.map((tip) => (
                    <li key={tip}>{tip}</li>
                ))}
            </ul>
            <p className="mt-2 text-[12px] leading-relaxed text-fg-3">
                Meta&apos;s WhatsApp policy asks that people agree to hear from a business before it messages them. ScalePods doesn&apos;t stop a cold message, but if people block or report it, WhatsApp can lower your daily limit or restrict the number.
            </p>
        </details>
    );
}
