import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { toE164 } from "@/lib/whatsapp/meta";
import { phonesOfLeads, recordOptIns } from "@/lib/whatsapp/opt-in";
import { isOptInSource } from "@/lib/whatsapp/opt-in-sources";
import { readInput } from '@/lib/validation/input';

/** POST { contact } or { lead_ids }, with how they agreed → saves the record. */
export const dynamic = "force-dynamic";

const Body = z.object({ source: z.string(), note: z.string().max(300).optional(), contact: z.string().max(32).optional(), lead_ids: z.array(z.string().uuid()).max(5000).optional() });

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success || !isOptInSource(parsed.data.source)) throw new HttpError(400, "Choose how they agreed.");
    const { contact, lead_ids, note } = parsed.data;
    const phones = lead_ids?.length ? [...(await phonesOfLeads(s.workspaceId, lead_ids)).values()].flat() : [toE164(contact) ?? ""].filter(Boolean);
    if (!phones.length) throw new HttpError(400, "There's no WhatsApp number to record this for.");
    try {
        return { added: await recordOptIns({ workspaceId: s.workspaceId, phones, source: parsed.data.source, note, userEmail: s.email }) };
    } catch (e: any) {
        if (/whatsapp_opt_ins/.test(String(e?.message))) throw new HttpError(503, "To keep this record, run 20270110_whatsapp_optin_inbox_clicks.sql in Supabase first.");
        throw e;
    }
});
