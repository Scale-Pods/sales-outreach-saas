/** One lead's details, read and changed by hand: the fields every message is filled from. */
import { shownPhone } from "@/lib/leads/shown-phone";
import { cleanEmail } from "@/lib/outreach/person";
import { HttpError } from "@/lib/platform/api";
import { SupabaseError, db, eq } from "@/lib/supabase/admin";
import { toE164 } from "@/lib/whatsapp/meta";

const TEXT_FIELDS = ["first_name", "last_name", "company", "job_title", "website"] as const;
const EXTRA = ["custom_fields", "custom_variables"] as const;
type Values = Record<string, unknown>;

const object = (v: unknown): Values => (v && typeof v === "object" && !Array.isArray(v) ? (v as Values) : {});
const simple = (v: unknown) => typeof v === "string" || typeof v === "number";
const limit = (v: string, max: number) => v.trim().slice(0, max);

export type LeadDetails = {
    first_name: string;
    last_name: string;
    email: string;
    phone: string;
    company: string;
    job_title: string;
    website: string;
    /** uploaded columns, by their name */
    extra: Record<string, string>;
};
export type LeadChanges = Partial<Omit<LeadDetails, "extra">> & { extra?: Record<string, string> };

async function find(workspaceId: string, leadId: string): Promise<any> {
    const [lead] = await db.get<any[]>(`leads?workspace_id=${eq(workspaceId)}&id=${eq(leadId)}&select=*&limit=1`);
    if (!lead) throw new HttpError(404, "That lead isn't in this workspace.");
    return lead;
}

export async function leadDetails(workspaceId: string, leadId: string): Promise<LeadDetails> {
    const lead = await find(workspaceId, leadId);
    const extra: Record<string, string> = {};
    for (const source of EXTRA) {
        for (const [key, value] of Object.entries(object(lead[source]))) if (simple(value)) extra[key] = String(value);
    }
    return {
        ...(Object.fromEntries(TEXT_FIELDS.map((f) => [f, String(lead[f] ?? "")])) as Record<(typeof TEXT_FIELDS)[number], string>),
        email: cleanEmail(lead.email) ?? "",
        phone: lead.phone_e164 || (shownPhone(lead.phone) ?? ""),
        extra,
    };
}

/** Saves only what was changed. Returns whether an email or number is now there that may join a channel. */
export async function updateLead(workspaceId: string, leadId: string, changes: LeadChanges): Promise<{ addresses: boolean }> {
    const lead = await find(workspaceId, leadId);
    const patch: Values = {};
    for (const f of TEXT_FIELDS) {
        if (changes[f] !== undefined) patch[f] = limit(changes[f]!, f === "website" ? 240 : 160) || null;
    }

    if (changes.email !== undefined) {
        const email = limit(changes.email, 254).toLowerCase();
        if (email && !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]{2,}$/.test(email)) throw new HttpError(400, "That email address doesn't look right.");
        patch.email = email || null;
        // what was found out about the old address says nothing about the new one
        Object.assign(patch, { verification_status: "unverified", verification_details: {}, verified_at: null, esp_type: null });
    }

    if (changes.phone !== undefined) {
        const typed = changes.phone.trim();
        const phone = typed ? (typed.startsWith("+") ? toE164(typed) : null) : null;
        if (typed && !phone) throw new HttpError(400, "Type the number with its country code, like +919876543210.");
        const old = lead.phone_e164;
        Object.assign(patch, { phone, phone_e164: phone, whatsapp_status: null, whatsapp_status_at: null });
        // the list of numbers to try must not keep the one that was replaced
        if (Array.isArray(lead.phone_numbers) && old) patch.phone_numbers = lead.phone_numbers.flatMap((n: unknown) => (n === old ? (phone ? [phone] : []) : [n]));
    }

    const email = "email" in patch ? patch.email : cleanEmail(lead.email);
    // the database counts only an address or a full number as a way to reach someone
    const phone = "phone_e164" in patch ? patch.phone_e164 : lead.phone_e164;
    if (("email" in patch || "phone_e164" in patch) && !email && !phone) throw new HttpError(400, "Keep an email address or a phone number, or there is no way to reach them.");

    if (changes.extra) {
        for (const source of EXTRA) {
            const next = { ...object(lead[source]) };
            let touched = false;
            for (const [key, value] of Object.entries(changes.extra)) {
                if (!Object.prototype.hasOwnProperty.call(next, key) || !simple(next[key])) continue;
                next[key] = limit(value, 2000);
                touched = true;
            }
            if (touched) patch[source] = next;
        }
    }

    if (!Object.keys(patch).length) return { addresses: false };
    try {
        await db.update(`leads?workspace_id=${eq(workspaceId)}&id=${eq(leadId)}`, patch);
    } catch (e) {
        if (e instanceof SupabaseError && (e.status === 409 || /23505|duplicate key/i.test(e.message))) {
            throw new HttpError(409, "Another lead already has that email address or phone number.");
        }
        throw e;
    }
    return { addresses: Boolean((changes.email !== undefined && patch.email) || (changes.phone !== undefined && patch.phone_e164)) };
}
