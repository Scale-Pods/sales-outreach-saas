"use client";

import { ExternalLink, FileText, ImageIcon, MapPin, Video } from "lucide-react";
import { cx } from "@/components/saas/ui";
import type { ParsedTemplateComponents } from "@/lib/whatsapp/template-components";
import type { Slot } from "@/lib/whatsapp/meta-template";

/**
 * The step's message to work in, the way the email editor shows its body: the approved text, with
 * each variable as a chip that says what fills it. Pressing a chip goes to that variable's settings.
 * The words themselves can't change here, because Meta approved them as they are.
 */
export type ChipState = "set" | "gaps" | "empty";
export type VariableChip = { text: string; state: ChipState };

const TONE: Record<ChipState, string> = {
    set: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    gaps: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    empty: "border-dashed border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300",
};
const MEDIA = { IMAGE: ["Image", ImageIcon], VIDEO: ["Video", Video], DOCUMENT: ["Document", FileText], LOCATION: ["Location", MapPin] } as const;

export function MessageCanvas({ parsed, slots, chips, active, onPick }: { parsed: ParsedTemplateComponents; slots: Slot[]; chips: VariableChip[]; active: number | null; onPick: (slot: number) => void }) {
    const chip = (i: number, key: string) => {
        const c = chips[i] ?? { text: "Choose…", state: "empty" as const };
        return (
            <button
                key={key}
                type="button"
                onClick={() => onPick(i)}
                aria-label={`${slots[i].label}: ${c.text}. Change what fills it`}
                className={cx("mx-0.5 inline-flex max-w-full items-center rounded-md border px-1.5 py-[1px] align-baseline text-[12.5px] font-medium leading-5 transition-shadow hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50", TONE[c.state], active === i && "ring-2 ring-emerald-500/50")}
            >
                <span className="truncate">{c.text}</span>
            </button>
        );
    };
    const fill = (text: string, kind: "body" | "header") =>
        text.split(/(\{\{\s*[^{}]+?\s*\}\})/g).map((part, k) => {
            const name = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(part)?.[1];
            const i = name ? slots.findIndex((s) => s.kind === kind && s.name === name) : -1;
            return i >= 0 ? chip(i, `${kind}-${k}`) : <span key={`${kind}-${k}`}>{part}</span>;
        });
    const media = parsed.headerFormat in MEDIA ? MEDIA[parsed.headerFormat as keyof typeof MEDIA] : null;
    const MediaIcon = media?.[1];
    return (
        <div className="glass-inset rounded-xl p-4">
            {media && MediaIcon && (
                <p className="mb-2 flex items-center gap-1.5 text-[12px] text-fg-3">
                    <MediaIcon size={13} /> {media[0]} at the top
                </p>
            )}
            {parsed.headerFormat === "TEXT" && parsed.headerText && <p className="mb-2 break-words text-[14px] font-semibold leading-6 text-fg">{fill(parsed.headerText, "header")}</p>}
            <div className="whitespace-pre-wrap break-words text-[13.5px] leading-7 text-fg">{fill(parsed.body, "body")}</div>
            {parsed.footer && <p className="mt-2 break-words text-[12px] text-fg-3">{parsed.footer}</p>}
            {parsed.previewButtons.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                    {parsed.previewButtons.map((b, k) => (
                        <span key={k} className="inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-1 text-[12px] text-fg-2" style={{ borderColor: "var(--line)" }}>
                            {b.type === "URL" && <ExternalLink size={11} className="shrink-0" />}
                            <span className="truncate">{b.text}</span>
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
}
