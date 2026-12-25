/**
 * Delivery funnel aggregation for a WhatsApp campaign (Item 15).
 * Computes counts and percentages for sent, delivered, read, replied, and failed
 * broken down by Meta error reason (`lib/whatsapp/failures.ts`).
 */
import { describeFailure } from "./failures";

export type FunnelMessageRow = {
    direction: string;
    status: string | null;
    error?: string | null;
    contact?: string | null;
    meta?: { error_code?: number | null; failure_category?: string | null; reply?: { group?: string } } | null;
};

export type DeliveryFunnel = {
    sent: number;
    delivered: number;
    read: number;
    replied: number;
    failed: number;
    delivered_pct: number;
    read_pct: number;
    replied_pct: number;
    failed_pct: number;
    failures_by_reason: Array<{ category: string; reason: string; count: number }>;
};

const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 1000) / 10 : 0);

/** Aggregates campaign channel_messages rows into funnel counts, percentages, and failure breakdown. */
export function computeDeliveryFunnel(messages: FunnelMessageRow[]): DeliveryFunnel {
    let sent = 0;
    let delivered = 0;
    let read = 0;
    let replied = 0;
    let failed = 0;
    const people = new Set<string>();
    const failureCounts = new Map<string, { category: string; reason: string; count: number }>();

    for (const m of messages) {
        if (m.direction === "inbound") {
            // a person who writes three times replied once; their phone's greeting isn't a reply
            const group = m.meta?.reply?.group;
            if (group === "auto" || group === "ooo" || (m.contact && people.has(m.contact))) continue;
            if (m.contact) people.add(m.contact);
            replied++;
            continue;
        }
        if (m.direction !== "outbound") continue;
        const st = String(m.status || "").toLowerCase();
        if (st === "failed") {
            failed++;
            const code = m.meta?.error_code ?? null;
            const info = describeFailure(code, m.error ?? null);
            const cat = m.meta?.failure_category || info.category;
            const key = `${cat}:${info.reason}`;
            const cur = failureCounts.get(key) ?? { category: cat, reason: info.reason, count: 0 };
            cur.count++;
            failureCounts.set(key, cur);
            continue;
        }
        sent++;
        if (st === "delivered" || st === "read" || st === "replied") delivered++;
        if (st === "read" || st === "replied") read++;
    }

    const totalAttempted = sent + failed;
    return {
        sent,
        delivered,
        read,
        replied,
        failed,
        delivered_pct: pct(delivered, sent),
        read_pct: pct(read, sent),
        replied_pct: pct(replied, sent),
        failed_pct: pct(failed, totalAttempted),
        failures_by_reason: [...failureCounts.values()].sort((a, b) => b.count - a.count),
    };
}
