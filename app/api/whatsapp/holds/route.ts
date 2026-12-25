import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { releaseHold, setHold } from "@/lib/whatsapp/holds";
import { toE164 } from "@/lib/whatsapp/meta";
import { readInput } from '@/lib/validation/input';

/**
 * Human handoff for one WhatsApp contact.
 *   POST   { contact, days: 1-365 | null, reason? } → pause campaign steps and AI replies for that many days, or for good (null)
 *   DELETE ?contact=+91…                          → lift it: outreach and AI replies resume
 */
export const dynamic = "force-dynamic";

const Body = z.object({ contact: z.string().min(6).max(32), days: z.number().int().min(1).max(365).nullable(), reason: z.string().max(300).optional() });
const MIGRATION = "Run supabase/migrations/whatsapp/20261223_failures_and_handoff.sql in Supabase to turn on handoff.";

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const parsed = Body.safeParse(await readInput(req, null));
    const contact = parsed.success ? toE164(parsed.data.contact) : null;
    if (!parsed.success || !contact) throw new HttpError(400, "Pick a contact and how long to pause.");
    const [lead] = await db.get<{ id: string }[]>(`leads?workspace_id=${eq(s.workspaceId)}&phone_e164=${eq(contact)}&select=id&limit=1`).catch(() => []);
    try {
        const hold = await setHold({ workspaceId: s.workspaceId, contact, days: parsed.data.days, reason: parsed.data.reason ?? null, userId: s.userId, userEmail: s.email, leadId: lead?.id ?? null });
        return { hold };
    } catch (e: any) {
        if (/contact_holds/.test(String(e?.message))) throw new HttpError(503, MIGRATION);
        throw e;
    }
});

export const DELETE = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const contact = toE164(new URL(req.url).searchParams.get("contact") || "");
    if (!contact) throw new HttpError(400, "That isn't a valid WhatsApp number.");
    await releaseHold(s.workspaceId, contact);
    return { ok: true };
});
