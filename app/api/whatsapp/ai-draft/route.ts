import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { draftWhatsAppReply } from "@/lib/whatsapp/ai-reply";
import { toE164 } from "@/lib/whatsapp/meta";
import { DAILY_LIMIT_MESSAGE, takeAiTurn } from "@/lib/whatsapp/ai-limits";
import { readInput } from '@/lib/validation/input';

/**
 * POST { to } → { text } : an AI reply to the contact's latest WhatsApp message, written with the
 * workspace's AI settings and knowledge base. Sends nothing; the person edits it and presses Send.
 */
export const dynamic = "force-dynamic";

const Body = z.object({ to: z.string().min(6).max(32) });

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.aiDraft, s.workspaceId, req);
    if (limited) return limited;
    const parsed = Body.safeParse(await readInput(req, null));
    const contact = parsed.success ? toE164(parsed.data.to) : null;
    if (!contact) throw new HttpError(400, "That isn't a valid WhatsApp number.");
    if (!(await takeAiTurn(s.workspaceId, "assist")).ok) throw new HttpError(429, DAILY_LIMIT_MESSAGE);
    const res = await draftWhatsAppReply(s.workspaceId, contact);
    if (!res.ok) throw new HttpError(409, res.error);
    return { text: res.text, trigger: res.trigger };
});
