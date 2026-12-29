/** Server only: who a number already wrote to first today, for Meta's daily limit. */
import { db } from "@/lib/supabase/admin";

/** Different people sent a template in the last 24 hours, counted only as far as `limit`. */
export async function writtenTo(scope: string, limit: number): Promise<Set<string>> {
    const people = new Set<string>();
    // without a limit there is nothing to count
    if (limit >= 100_000) return people;
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    for (let offset = 0; offset < 100_000 && people.size < limit; offset += 1000) {
        const rows = await db.get<{ contact: string | null; id?: string }[]>(
            `channel_messages?${scope}&channel=eq.whatsapp&direction=eq.outbound&message_type=eq.template&status=neq.failed&sent_at=gte.${encodeURIComponent(since)}&select=id,contact&order=sent_at.desc&limit=1000&offset=${offset}`,
        );
        for (const r of rows) people.add(r.contact ?? r.id ?? String(people.size));
        if (rows.length < 1000) break;
    }
    return people;
}
