/** How names and times read in Conversations: shared by the chat list and the open chat. */

export const hoursLeft = (ms: number) => {
    const h = Math.floor(ms / 3600_000);
    return h >= 1 ? `${h}h` : `${Math.max(1, Math.round(ms / 60_000))}m`;
};

const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", TIME);
/** "Today", "Yesterday", "23 Dec", or with the year once it's an older one. */
export function dayOf(iso: string) {
    const d = new Date(iso);
    const now = new Date();
    const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400_000);
    if (days === 0) return "Today";
    if (days === 1) return "Yesterday";
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

const initials = (name: string | null) => (name || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "#";

export function Avatar({ name }: { name: string | null }) {
    return (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tint/[0.08] text-[12px] font-semibold text-fg-2" aria-hidden>
            {initials(name)}
        </span>
    );
}
