/**
 * What the campaign lists share: a share of a number, the progress bar, and opening a campaign by
 * clicking anywhere on its row or card.
 */
import type { MouseEvent } from "react";

/** "part" as a share of "total": "0%", "4.5%", "75%". Nothing when there is no total to compare with. */
export function share(part: number, total: number): string | null {
    if (!(total > 0)) return null;
    const value = Math.min(100, Math.max(0, (part / total) * 100));
    return `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)}%`;
}

/** A count with its share beside it. */
export function CountShare({ count, of }: { count: number; of: number }) {
    const percent = share(count, of);
    return (
        <span className="tabular-nums">
            {count.toLocaleString()}
            {percent && <span className="ml-1.5 text-[11.5px] font-normal text-fg-3">{percent}</span>}
        </span>
    );
}

/** How many of the campaign's leads have had at least one message. */
export function LeadProgress({ reached, total, className = "" }: { reached: number; total: number; className?: string }) {
    const done = Math.min(reached, total);
    const width = total > 0 ? (done / total) * 100 : 0;
    return (
        <div className={`min-w-[140px] ${className}`}>
            <div className="flex items-center gap-2">
                <span className="w-9 shrink-0 text-[12px] font-semibold tabular-nums text-fg">{share(done, total) ?? "0%"}</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-tint/[0.08]" role="progressbar" aria-label="Leads reached" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
                    <div className={`h-full rounded-full transition-[width] duration-500 ${width >= 100 ? "bg-success" : "bg-brand"}`} style={{ width: `${width}%` }} />
                </div>
            </div>
            <p className="mt-0.5 text-[11px] tabular-nums text-fg-3">{total > 0 ? `${done.toLocaleString()} of ${total.toLocaleString()} leads reached` : "No leads yet"}</p>
        </div>
    );
}

/**
 * Whether a click on a row or card should open it: not when it landed on one of its own buttons or
 * links, and not when the person was selecting text.
 */
export function opensCampaign(e: MouseEvent<HTMLElement>): boolean {
    const target = e.target as HTMLElement;
    // a click inside a menu or dialog that is drawn elsewhere still bubbles up to here
    if (!e.currentTarget.contains(target)) return false;
    if (target.closest("button, a, input, select, textarea, label, [role='button']")) return false;
    return !window.getSelection()?.toString();
}
