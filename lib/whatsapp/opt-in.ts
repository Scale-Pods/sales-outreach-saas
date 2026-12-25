/**
 * The record of who agreed to get WhatsApp messages (table whatsapp_opt_ins), and the workspace's two
 * sending rules. Meta asks a business to have each person's permission before it writes first.
 * Before 20270110_whatsapp_optin_inbox_clicks.sql runs there is no table: nothing is asked for.
 */
import { db, eq } from "@/lib/supabase/admin";
import { toE164 } from "./meta";
import type { OptInSource } from "./opt-in-sources";

export type SendingRules = {
    /** campaigns only start for people with a record that they agreed */
    requireOptIn: boolean;
    /** campaigns wait while Meta rates a number low, and send half as much while it is medium */
    protectRating: boolean;
};
export const DEFAULT_RULES: SendingRules = { requireOptIn: true, protectRating: true };
const RULES_KEY = "whatsapp.sending";

/** The workspace's rules. Throws when they can't be read, so a sender never guesses them. */
export async function sendingRules(workspaceId: string): Promise<SendingRules> {
    const [row] = await db.get<{ value: Partial<SendingRules> | null }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=eq.${RULES_KEY}&select=value&limit=1`);
    return { requireOptIn: row?.value?.requireOptIn !== false, protectRating: row?.value?.protectRating !== false };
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

/** Records that these numbers agreed. An earlier record is kept as it was: the first yes is the one that counts. */
export async function recordOptIns(input: { workspaceId: string; phones: string[]; source: OptInSource; note?: string | null; userEmail?: string | null }): Promise<number> {
    const phones = [...new Set(input.phones.map((p) => toE164(p)).filter((p): p is string => Boolean(p)))];
    let added = 0;
    for (const part of chunks(phones, 500)) {
        const rows = await db.insert<unknown[]>(
            "whatsapp_opt_ins",
            part.map((phone) => ({ workspace_id: input.workspaceId, phone, source: input.source, note: input.note?.trim().slice(0, 300) || null, recorded_by_email: input.userEmail ?? null })),
            { upsert: "workspace_id,phone", ignoreDuplicates: true },
        );
        added += rows?.length ?? 0;
    }
    return added;
}

/** The numbers of these leads (every number a lead has), for recording or checking. */
export async function phonesOfLeads(workspaceId: string, leadIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const part of chunks([...new Set(leadIds)], 150)) {
        const rows = await db.get<{ id: string; phone_e164: string | null; phone_numbers?: unknown }[]>(`leads?workspace_id=${eq(workspaceId)}&id=in.(${part.map(encodeURIComponent).join(",")})&select=*`);
        for (const r of rows) {
            const extra = Array.isArray(r.phone_numbers) ? r.phone_numbers.map((p: any) => (typeof p === "string" ? p : p?.phone_e164 || p?.phone || p?.number)) : [];
            out.set(r.id, [r.phone_e164, ...extra].map((p) => toE164(p as string)).filter((p): p is string => Boolean(p)));
        }
    }
    return out;
}

/** Of these leads, the ones with no record that they agreed. Empty when the table isn't there yet. */
export async function leadsWithoutOptIn(workspaceId: string, leadIds: string[]): Promise<Set<string>> {
    const probe = await optInsFor(workspaceId, []);
    if (probe === null || !leadIds.length) return new Set();
    const phones = await phonesOfLeads(workspaceId, leadIds);
    const found = (await optInsFor(workspaceId, [...phones.values()].flat())) ?? new Map();
    // the lead's first number is the one that's written to first, so that is the one that needs the record
    return new Set(leadIds.filter((id) => !(phones.get(id) ?? []).some((p) => found.has(p))));
}
