/**
 * The record of who agreed to get WhatsApp messages (table whatsapp_opt_ins), and the workspace's
 * sending rule. The record is for the team's own reference: it never stops a message from going.
 * Opt-outs are separate (the blocklist) and always stop messages.
 */
import { db, eq } from "@/lib/supabase/admin";

export type SendingRules = {
    /** campaigns wait while Meta rates a number low, and send half as much while it is medium */
    protectRating: boolean;
};
export const DEFAULT_RULES: SendingRules = { protectRating: true };
const RULES_KEY = "whatsapp.sending";

/** The workspace's rules. Throws when they can't be read, so a sender never guesses them. */
export async function sendingRules(workspaceId: string): Promise<SendingRules> {
    const [row] = await db.get<{ value: Partial<SendingRules> | null }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=eq.${RULES_KEY}&select=value&limit=1`);
    return { protectRating: row?.value?.protectRating !== false };
}

export async function saveSendingRules(workspaceId: string, rules: SendingRules, userId?: string | null) {
    await db.insert(
        "workspace_settings",
        { workspace_id: workspaceId, key: RULES_KEY, value: rules, updated_by: userId ?? null, updated_at: new Date().toISOString() },
        { upsert: "workspace_id,key" },
    );
}

const missingTable = (e: any) => /whatsapp_opt_ins/i.test(String(e?.message)) && /not exist|could not find|schema cache|PGRST205|42P01/i.test(`${e?.code} ${e?.message}`);

const chunks = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const inList = (values: string[]) => values.map((v) => `"${encodeURIComponent(v)}"`).join(",");

export type OptIn = { phone: string; source: string; note: string | null; recorded_by_email: string | null; opted_in_at: string };

/** The records for these numbers, by number. `null` when the table isn't there yet. */
export async function optInsFor(workspaceId: string, phones: string[]): Promise<Map<string, OptIn> | null> {
    const list = [...new Set(phones.filter(Boolean))];
    const out = new Map<string, OptIn>();
    try {
        // an empty list still has to find out whether the table is there
        for (const part of chunks(list.length ? list : ["-"], 200)) {
            const rows = await db.get<OptIn[]>(`whatsapp_opt_ins?workspace_id=${eq(workspaceId)}&phone=in.(${inList(part)})&select=phone,source,note,recorded_by_email,opted_in_at`);
            for (const r of rows) out.set(r.phone, r);
        }
    } catch (e) {
        if (missingTable(e)) return null;
        throw e;
    }
    return out;
}
