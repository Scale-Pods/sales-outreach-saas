/**
 * Human handoff: a person takes over a conversation, so automated outreach to that contact stops,
 * for a number of days or until someone lifts it. Campaign steps and AI auto-replies both respect it;
 * a person can still write from the Conversations page. Stored in contact_holds (channel-neutral).
 */
import { db, eq } from "@/lib/supabase/admin";

export type Hold = { contact: string; until: string | null; reason: string | null; created_at: string; created_by_email?: string | null };

export const HOLD_DAY_CHOICES = [1, 2, 3, 7, 14, 30] as const;

const isActive = (h: { until: string | null; released_at?: string | null }, now = Date.now()) => !h.released_at && (h.until === null || Date.parse(h.until) > now);

/** Active holds for these contacts on WhatsApp (or on every channel), keyed by contact. */
export async function activeHolds(workspaceId: string, contacts: string[]): Promise<Map<string, Hold>> {
    const out = new Map<string, Hold>();
    const list = [...new Set(contacts.filter(Boolean))];
    if (!list.length) return out;
    const q = (cols: string) =>
        db.get<(Hold & { released_at: string | null })[]>(
            `contact_holds?workspace_id=${eq(workspaceId)}&channel=in.(whatsapp,all)&released_at=is.null&contact=in.(${list.map((c) => `"${encodeURIComponent(c)}"`).join(",")})&select=${cols}`,
        );
    const base = "contact,until,reason,created_at,released_at";
    // created_by_email comes with 11_ai_drafts_and_takeover.sql; before the first migration there are no holds
    const rows = await q(`${base},created_by_email`).catch(() => q(base).catch(() => [] as (Hold & { released_at: string | null })[]));
    for (const r of rows) if (isActive(r)) out.set(r.contact, { contact: r.contact, until: r.until, reason: r.reason, created_at: r.created_at, created_by_email: r.created_by_email ?? null });
    return out;
}

export async function activeHold(workspaceId: string, contact: string): Promise<Hold | null> {
    return (await activeHolds(workspaceId, [contact])).get(contact) ?? null;
}

/** Pauses outreach to a contact for `days`, or for good when days is null. */
export async function setHold(input: { workspaceId: string; contact: string; days: number | null; reason?: string | null; userId?: string | null; userEmail?: string | null; leadId?: string | null }) {
    const until = input.days === null ? null : new Date(Date.now() + input.days * 86400_000).toISOString();
    const row: Record<string, unknown> = {
        workspace_id: input.workspaceId,
        channel: "whatsapp",
        contact: input.contact,
        lead_id: input.leadId ?? null,
        until,
        reason: input.reason ?? null,
        created_by: input.userId ?? null,
        created_at: new Date().toISOString(),
        released_at: null,
    };
    const save = (r: Record<string, unknown>) => db.insert<Hold[]>("contact_holds", r, { upsert: "workspace_id,channel,contact" });
    try {
        const [saved] = await save({ ...row, created_by_email: input.userEmail ?? null });
        return saved;
    } catch (e: any) {
        if (!/created_by_email/.test(String(e?.message))) throw e;
        const [saved] = await save(row); // before 11_ai_drafts_and_takeover.sql
        return saved;
    }
}

export async function releaseHold(workspaceId: string, contact: string) {
    await db.update(`contact_holds?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&contact=${eq(contact)}&released_at=is.null`, { released_at: new Date().toISOString() });
}
