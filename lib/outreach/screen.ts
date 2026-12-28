/**
 * The same questions for a whole list at once, for the screens: who in it is blocked, who has replied
 * before, and which numbers sit on several people. A preview and a warning; mayContact() decides at send time.
 */
import { orderedLeadPhones } from "@/lib/whatsapp/multi-phone";
import { cleanEmail, cleanPhone } from "./person";
import { isNotSetUp, type Filter, type Store } from "./store";

export type ScreenLead = { id: string; email?: string | null; phone_e164?: string | null; phone_numbers?: unknown };
export type Screened = { blocked: Set<string>; replied: Set<string>; sharedPhones: Set<string> };

const chunks = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

export async function screenLeads(store: Store, workspaceId: string, leads: ScreenLead[]): Promise<Screened> {
    const ws: Filter = ["workspace_id", "eq", workspaceId];
    const of = new Map(
        leads.map((l) => [l.id, { email: cleanEmail(l.email), phones: orderedLeadPhones(l as any).map(cleanPhone).filter((p): p is string => Boolean(p)) }]),
    );
    const emailsByPhone = new Map<string, Set<string>>();
    for (const { email, phones } of of.values()) {
        for (const p of phones) {
            const set = emailsByPhone.get(p) ?? new Set<string>();
            if (email) set.add(email);
            emailsByPhone.set(p, set);
        }
    }
    const sharedPhones = new Set([...emailsByPhone].filter(([, emails]) => emails.size > 1).map(([p]) => p));

    const values = new Set<string>();
    for (const { email, phones } of of.values()) {
        if (email) {
            values.add(email);
            values.add(email.split("@")[1]);
        }
        phones.forEach((p) => values.add(p));
    }
    const blockedValues = new Map<string, string>();
    const repliedAddresses = new Set<string>();
    for (const part of chunks([...values], 150)) {
        const blocks = await store.select<{ value: string; reason?: string | null; resubscribed_at?: string | null }>("global_blocklist", "*", [ws, ["value", "in", part]]);
        for (const b of blocks) if (!b.resubscribed_at) blockedValues.set(b.value, b.reason ?? "");
        try {
            const events = await store.select<{ address: string }>("contact_events", "address", [ws, ["kind", "eq", "reply"], ["address", "in", part]], { limit: 1000 });
            events.forEach((e) => repliedAddresses.add(e.address));
        } catch (e) {
            if (!isNotSetUp(e, "contact_events")) throw e;
        }
    }
    const repliedLeads = new Set<string>();
    for (const part of chunks([...of.keys()], 150)) {
        const rows = await store.select<{ lead_id: string }>("campaign_leads", "lead_id", [ws, ["lead_id", "in", part], ["status", "eq", "replied"]], { limit: 1000 });
        rows.forEach((r) => repliedLeads.add(r.lead_id));
    }

    const blocked = new Set<string>();
    const replied = new Set<string>();
    for (const [id, { email, phones }] of of) {
        // a bounce blocks that address, not the person
        const gone = (v: string | null | undefined) => Boolean(v) && blockedValues.has(v!) && blockedValues.get(v!) !== "hard_bounce";
        if (gone(email) || gone(email?.split("@")[1]) || phones.some((p) => gone(p) && !(email && sharedPhones.has(p)))) blocked.add(id);
        if (repliedLeads.has(id) || (email && repliedAddresses.has(email)) || phones.some((p) => repliedAddresses.has(p))) replied.add(id);
    }
    return { blocked, replied, sharedPhones };
}
