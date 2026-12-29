/**
 * Which numbers Meta has already told us can't get WhatsApp messages.
 *
 * Meta has no way to ask whether a number is on WhatsApp. The first real send is the check: error
 * 131026 comes back, the number is remembered from that message, and no campaign of the workspace sends
 * to it again. A later delivery, or a message from the number, shows it works after all.
 */
import { db, eq } from "@/lib/supabase/admin";
import { orderedLeadPhones } from "./multi-phone";

type Row = { contact: string | null; sent_at: string | null };
const list = (xs: string[]) => xs.map(encodeURIComponent).join(",");

async function latest(workspaceId: string, phones: string[], filter: string): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (let i = 0; i < phones.length; i += 100) {
        const chunk = phones.slice(i, i + 100);
        for (let offset = 0; offset < 5_000; offset += 1000) {
            const rows = await db.get<Row[]>(`channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&contact=in.(${list(chunk)})&${filter}&select=contact,sent_at&order=sent_at.desc&limit=1000&offset=${offset}`);
            for (const r of rows) if (r.contact && !out.has(r.contact)) out.set(r.contact, r.sent_at ?? "");
            if (rows.length < 1000) break;
        }
    }
    return out;
}

/** The numbers of these that a send has shown aren't on WhatsApp. */
export async function deadNumbers(workspaceId: string, phones: string[]): Promise<Set<string>> {
    const all = [...new Set(phones.filter(Boolean))];
    if (!all.length) return new Set();
    const failed = await latest(workspaceId, all, "direction=eq.outbound&status=eq.failed&meta->>failure_category=in.(not_on_whatsapp,invalid)");
    if (!failed.size) return new Set();
    const [reached, wrote] = await Promise.all([
        latest(workspaceId, [...failed.keys()], "direction=eq.outbound&status=in.(delivered,read,replied)"),
        latest(workspaceId, [...failed.keys()], "direction=eq.inbound"),
    ]);
    const time = (at: string | undefined) => (at ? Date.parse(at) || 0 : 0);
    return new Set([...failed].filter(([n, at]) => Math.max(time(reached.get(n)), time(wrote.get(n))) <= time(at)).map(([n]) => n));
}

/** Shown on the enrolment when a lead is stopped because none of their numbers works. */
export const noNumberLeft = (count: number) => (count > 1 ? `None of this lead's ${count} numbers is on WhatsApp, so they were stopped.` : "This lead's number isn't on WhatsApp and there's no other to try, so they were stopped.");

export type NumberState = "not_on_whatsapp" | "in_use" | "next" | "spare";
/** Each of a lead's numbers and what is known about it, in the order they are tried. */
export function numberStates(lead: Parameters<typeof orderedLeadPhones>[0] & { whatsapp_status?: string | null }, dead: Set<string>, en: { status: string; tried_phones?: string[] | null; delivered_phone?: string | null }): { number: string; state: NumberState }[] {
    let taken = false;
    const open = ["pending", "queued", "sent"].includes(en.status);
    return orderedLeadPhones(lead).map((number) => {
        const flagged = number === lead.phone_e164 && ["not_on_whatsapp", "invalid"].includes(String(lead.whatsapp_status));
        if (dead.has(number) || flagged || en.tried_phones?.includes(number)) return { number, state: "not_on_whatsapp" as const };
        if (taken) return { number, state: "spare" as const };
        taken = true;
        if (en.delivered_phone === number) return { number, state: "in_use" as const };
        return { number, state: open ? ("next" as const) : ("spare" as const) };
    });
}
