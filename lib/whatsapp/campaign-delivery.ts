/**
 * How far each WhatsApp campaign's messages got, counted in people: who was sent one, who received
 * one and who read one. Read from the messages themselves, like the campaign's delivery funnel.
 */
import { db, eq } from "@/lib/supabase/admin";

export type Delivery = { reached: number; delivered: number; read: number };
export type DeliveryRow = { campaign_id: string | null; campaign_lead_id: string | null; contact: string | null; status: string | null };

export function countDelivery(campaignIds: string[], rows: DeliveryRow[]): Record<string, Delivery> {
    const seen = new Map(campaignIds.map((id) => [id, { reached: new Set<string>(), delivered: new Set<string>(), read: new Set<string>() }]));
    for (const m of rows) {
        const of = m.campaign_id ? seen.get(m.campaign_id) : undefined;
        const person = m.campaign_lead_id ?? m.contact;
        const status = String(m.status ?? "").toLowerCase();
        if (!of || !person || status === "failed" || status === "queued") continue;
        of.reached.add(person);
        if (status === "delivered" || status === "read" || status === "replied") of.delivered.add(person);
        if (status === "read" || status === "replied") of.read.add(person);
    }
    return Object.fromEntries([...seen].map(([id, s]) => [id, { reached: s.reached.size, delivered: s.delivered.size, read: s.read.size }]));
}

// PostgREST answers at most 1,000 rows at a time
const PAGE = 1000;
const MAX_PAGES = 50;

/** null when there are too many messages to count here, so the list shows none rather than wrong ones. */
export async function campaignDelivery(workspaceId: string, campaignIds: string[]): Promise<Record<string, Delivery> | null> {
    const list = campaignIds.map(encodeURIComponent).join(",");
    const rows: DeliveryRow[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
        const part = await db.get<DeliveryRow[]>(
            `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&direction=eq.outbound&campaign_id=in.(${list})&select=campaign_id,campaign_lead_id,contact,status&order=id.asc&limit=${PAGE}&offset=${page * PAGE}`,
        );
        rows.push(...part);
        if (part.length < PAGE) return countDelivery(campaignIds, rows);
    }
    return null;
}
