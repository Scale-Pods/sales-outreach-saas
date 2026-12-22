/**
 * Maqsam (GCC: UAE, Saudi Arabia, Qatar, Kuwait, Bahrain, Oman) numbers are not something a customer can set up alone: Maqsam asks for the company's
 * trade licence in that country (KYC) and has to switch on a SIP trunk. So the customer sends a request here and
 * the ScalePods team gets the number from Maqsam and connects it to the customer's Vapi account
 * (Developer admin → workspace → Voice → Maqsam line), using the Vapi key the customer already connected.
 * The customer never shares a Vapi password and never types SIP details.
 *
 * The request is a support ticket plus a small record in workspace_settings (key "voice.maqsam_request"),
 * so the setup screen can show "request sent". No licence file is uploaded here: the team asks for it by e-mail.
 */
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { GCC } from "@/lib/voice/stack";

export const MAQSAM_REQUEST_KEY = "voice.maqsam_request";

export const MAQSAM_NUMBER_TYPES = ["landline", "mobile", "toll-free", "any"] as const;
export const MAQSAM_DIRECTIONS = ["outbound", "inbound", "both"] as const;

export type MaqsamRequestInput = {
    company: string;
    country: string;
    licenceNumber: string;
    authority: string;
    contactName: string;
    contactPhone: string;
    contactEmail: string;
    city: string;
    numberType: (typeof MAQSAM_NUMBER_TYPES)[number];
    direction: (typeof MAQSAM_DIRECTIONS)[number];
    notes: string;
};

/** What is kept on the workspace once the request is sent (no licence details: those are in the ticket). */
export type MaqsamRequestRecord = { at: string; ticket: number; ref: string; company: string; country?: string; city: string; numberType: string; direction: string };

const text = (v: unknown, what: string, min: number, max: number) => {
    const s = String(v ?? "").replace(/\s+/g, " ").trim();
    if (s.length < min) throw new HttpError(400, `Enter ${what}.`);
    return s.slice(0, max);
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], what: string): T => {
    const s = String(v ?? "") as T;
    if (!list.includes(s)) throw new HttpError(400, `Choose ${what}.`);
    return s;
};

export function parseMaqsamRequest(b: any): MaqsamRequestInput {
    const country = oneOf(b?.country ?? "AE", GCC.map((g) => g.value), "the country for the number");
    const licenceNumber = text(b?.licenceNumber, "your trade licence number", 3, 60);
    if (!/^[A-Za-z0-9][A-Za-z0-9 ./_-]{1,58}[A-Za-z0-9]$/.test(licenceNumber)) throw new HttpError(400, "The trade licence number can only have letters, digits, spaces and . / - _");
    const contactPhone = String(b?.contactPhone ?? "").replace(/[\s()-]/g, "");
    if (!/^\+[1-9]\d{6,14}$/.test(contactPhone)) throw new HttpError(400, "Enter a contact phone number with the country code, for example +971501234567.");
    const contactEmail = String(b?.contactEmail ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contactEmail) || contactEmail.length > 120) throw new HttpError(400, "Enter the e-mail address we should write to.");
    return {
        country,
        company: text(b?.company, "your company's legal name", 2, 120),
        licenceNumber,
        authority: text(b?.authority, "the authority that issued the licence", 2, 80),
        contactName: text(b?.contactName, "the name of the person Maqsam can contact", 2, 80),
        contactPhone,
        contactEmail,
        city: text(b?.city, "the city for the number", 2, 60),
        numberType: oneOf(b?.numberType, MAQSAM_NUMBER_TYPES, "a number type"),
        direction: oneOf(b?.direction, MAQSAM_DIRECTIONS, "outbound, inbound or both"),
        notes: String(b?.notes ?? "").trim().slice(0, 500),
    };
}

/** The ticket text the team works from. Nothing secret goes in it. */
export function maqsamRequestMessage(i: MaqsamRequestInput, workspace: { id: string }) {
    return [
        `Maqsam number request (${GCC.find((g) => g.value === i.country)?.label ?? i.country})`,
        "",
        `Country: ${GCC.find((g) => g.value === i.country)?.label ?? i.country}`,
        `Company: ${i.company}`,
        `Trade licence number: ${i.licenceNumber}`,
        `Issued by: ${i.authority}`,
        `Contact for Maqsam: ${i.contactName}, ${i.contactPhone}`,
        `Customer e-mail (write to this address): ${i.contactEmail}`,
        `City: ${i.city}`,
        `Number type: ${i.numberType}`,
        `Calls: ${i.direction}`,
        i.notes ? `Notes: ${i.notes}` : "",
        "",
        "What the team does:",
        "1. E-mail the customer (address above) and ask for a copy of the trade licence for that country (PDF or photo). Maqsam needs it for KYC.",
        "2. Get the number from Maqsam, and ask Maqsam to turn on a SIP trunk to Vapi.",
        `3. Connect the number to the customer's Vapi account: Developer admin → workspace ${workspace.id} → Voice → Maqsam line. Ask the customer by e-mail for what you need for their Vapi account (never in a ticket); if their Vapi key is already saved in the workspace, use that.`,
        "4. Tell the customer the number is ready. Their setup guide continues by itself.",
    ]
        .filter((l, idx, all) => l !== "" || all[idx - 1] !== "")
        .join("\n");
}

export async function getMaqsamRequest(workspaceId: string): Promise<MaqsamRequestRecord | null> {
    const rows = await db.get<{ value: MaqsamRequestRecord }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=eq.${MAQSAM_REQUEST_KEY}&select=value`).catch(() => []);
    return rows[0]?.value?.at ? rows[0].value : null;
}

export async function saveMaqsamRequest(workspaceId: string, record: MaqsamRequestRecord) {
    await db.insert("workspace_settings", { workspace_id: workspaceId, key: MAQSAM_REQUEST_KEY, value: record }, { upsert: "workspace_id,key" });
}
