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
    meta?: { error_code?: number | null; failure_category?: string | null; reply?: { group?: string }; step_order?: number; variant?: string } | null;
    campaign_lead_id?: string | null;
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
export function computeDeliveryFunnel(
    messages: FunnelMessageRow[],
    opts?: { repliedLeads?: number },
): DeliveryFunnel {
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

    // Keep funnel Replied aligned with campaign_leads.status='replied' when a reply arrived without quoting the template.
    if (typeof opts?.repliedLeads === "number" && opts.repliedLeads > replied) {
        replied = opts.repliedLeads;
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

export type VersionResult = { step_order: number; version: "a" | "b"; sent: number; read: number; replied: number; clicked: number };

/** How each version of an A/B step did, counted per person. */
export function computeVersionResults(
    messages: FunnelMessageRow[],
    clicks: { campaign_lead_id: string | null; step_order: number | null }[],
    repliedLeadIds?: Iterable<string>,
): VersionResult[] {
    // a reply is a person writing back at all; their phone's automatic greeting doesn't count
    const replied = new Set(messages.filter((m) => m.direction === "inbound" && m.meta?.reply?.group !== "auto" && m.meta?.reply?.group !== "ooo").map((m) => m.contact));
    const repliedByLead = new Set<string>(repliedLeadIds ?? []);
    const clicked = new Set(clicks.map((c) => `${c.campaign_lead_id}:${c.step_order}`));
    const out = new Map<string, VersionResult>();
    for (const m of messages) {
        const version = m.meta?.variant;
        const step = m.meta?.step_order;
        if (m.direction !== "outbound" || !step || (version !== "a" && version !== "b") || m.status === "failed") continue;
        const key = `${step}:${version}`;
        const row = out.get(key) ?? { step_order: step, version, sent: 0, read: 0, replied: 0, clicked: 0 };
        out.set(key, row);
        row.sent++;
        if (m.status === "read" || m.status === "replied") row.read++;
        if ((m.contact && replied.has(m.contact)) || (m.campaign_lead_id && repliedByLead.has(m.campaign_lead_id))) row.replied++;
        if (clicked.has(`${m.campaign_lead_id}:${step}`)) row.clicked++;
    }
    return [...out.values()].sort((a, b) => a.step_order - b.step_order || a.version.localeCompare(b.version));
}
