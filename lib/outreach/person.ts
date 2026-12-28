/**
 * Who a message is really going to. One person can be two lead records (one with an email, one with
 * only a phone), so a reply or an opt-out has to be matched on both. A number that sits on the records
 * of several different emails (an office line) is "shared": it still ties a reply to all of them, but it
 * never carries one person's opt-out over to another person's email.
 */
import { orderedLeadPhones } from "@/lib/whatsapp/multi-phone";
import type { Store } from "./store";

export type PersonRef = { leadId?: string | null; email?: string | null; phone?: string | null };

export type Person = {
    /** the records that are this person: the one asked about, and any with the same email or own number */
    ownLeadIds: string[];
    /** those, plus records that only share a number with them */
    leadIds: string[];
    emails: string[];
    phones: string[];
    sharedPhones: string[];
};

type LeadRow = { id: string; email: string | null; phone_e164: string | null; phone_numbers?: unknown; country?: string | null; custom_fields?: Record<string, unknown> | null; custom_variables?: Record<string, unknown> | null };

/** More matches than this is a number that is plainly not one person's. */
const MAX_RECORDS = 50;

export const cleanEmail = (v: unknown): string | null => {
    const s = String(v ?? "").trim().toLowerCase();
    return s.includes("@") && !s.endsWith("@phone.invalid") ? s : null;
};
export const cleanPhone = (v: unknown): string | null => {
    const d = String(v ?? "").replace(/\D/g, "");
    return d.length >= 8 && d.length <= 15 ? `+${d}` : null;
};
const phonesOf = (l: LeadRow) => orderedLeadPhones(l as any, 5).map(cleanPhone).filter((p): p is string => Boolean(p));
const uniq = <T>(xs: (T | null | undefined)[]) => [...new Set(xs.filter((x): x is T => Boolean(x)))];

export async function findPerson(store: Store, workspaceId: string, ref: PersonRef): Promise<Person> {
    const found = new Map<string, LeadRow>();
    const ws = ["workspace_id", "eq", workspaceId] as const;
    const add = (rows: LeadRow[]) => rows.forEach((r) => found.set(r.id, r));
    const byEmail = (email: string) => store.select<LeadRow>("leads", "*", [[...ws], ["email", "ilike", email]], { limit: MAX_RECORDS });
    const byPhones = (phones: string[]) => store.select<LeadRow>("leads", "*", [[...ws], ["phone_e164", "in", phones]], { limit: MAX_RECORDS });

    const email = cleanEmail(ref.email);
    const phone = cleanPhone(ref.phone);
    if (ref.leadId) add(await store.select<LeadRow>("leads", "*", [[...ws], ["id", "eq", ref.leadId]], { limit: 1 }));
    if (email) add(await byEmail(email));
    if (phone) add(await byPhones([phone]));
    const direct = [...found.values()];

    const directEmails = uniq([email, ...direct.map((l) => cleanEmail(l.email))]);
    const directPhones = uniq([phone, ...direct.flatMap(phonesOf)]);
    // one more round: the same person's other record
    for (const e of directEmails.slice(0, 10)) add(await byEmail(e));
    if (directPhones.length) add(await byPhones(directPhones.slice(0, 20)));
    const all = [...found.values()];

    const sharedPhones = directPhones.filter((p) => uniq(all.filter((l) => phonesOf(l).includes(p)).map((l) => cleanEmail(l.email))).length > 1);
    // a record is theirs when it has one of their emails, or one of their numbers that isn't shared
    const theirs = all.filter(
        (l) =>
            l.id === ref.leadId ||
            (cleanEmail(l.email) !== null && directEmails.includes(cleanEmail(l.email)!)) ||
            (!cleanEmail(l.email) && phonesOf(l).some((p) => directPhones.includes(p))) ||
            phonesOf(l).some((p) => directPhones.includes(p) && !sharedPhones.includes(p)),
    );
    // asked about only by a shared number: everyone on it is who wrote, as far as we can know
    const own = theirs.length ? theirs : all;
    return {
        ownLeadIds: uniq([ref.leadId, ...own.map((l) => l.id)]),
        leadIds: uniq([ref.leadId, ...all.map((l) => l.id)]),
        emails: uniq([email, ...own.map((l) => cleanEmail(l.email))]),
        phones: uniq([phone, ...own.flatMap(phonesOf)]),
        sharedPhones,
    };
}
