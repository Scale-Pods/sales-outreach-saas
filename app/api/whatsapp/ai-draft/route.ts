import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { draftWhatsAppReply } from "@/lib/whatsapp/ai-reply";
import { toE164 } from "@/lib/whatsapp/meta";

/**
 * POST { to } → { text } : an AI reply to the contact's latest WhatsApp message, written with the
 * workspace's AI settings and knowledge base. Sends nothing; the person edits it and presses Send.
 */
export const dynamic = "force-dynamic";

const Body = z.object({ to: z.string().min(6).max(32) });

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const parsed = Body.safeParse(await req.json().catch(() => null));
    const contact = parsed.success ? toE164(parsed.data.to) : null;
    if (!contact) throw new HttpError(400, "That isn't a valid WhatsApp number.");
    const res = await draftWhatsAppReply(s.workspaceId, contact);
    if (!res.ok) throw new HttpError(409, res.error);
    return { text: res.text, trigger: res.trigger };
});
