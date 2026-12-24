import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { sendWhatsApp } from "@/lib/whatsapp/send";
import { activeHold } from "@/lib/whatsapp/holds";
import { aiMode } from "@/lib/whatsapp/ai-reply";
import { expireOpenDrafts } from "@/lib/whatsapp/ai-drafts";
import { toE164 } from "@/lib/whatsapp/meta";

/**
 * One WhatsApp message from the messages page: free text inside the 24-hour window, or an approved template.
 * Uses the workspace's own number, or ScalePods' line when none is connected.
 * While the AI sends replies on its own, a person takes over first (Pause AI), so the two never answer the
 * same customer at once. Each message records who sent it, and an AI reply still waiting goes out of date.
 */
export const dynamic = "force-dynamic";

const Body = z.object({
    to: z.string().min(6).max(32),
    text: z.string().min(1).max(4096).optional(),
    template: z.object({ name: z.string().min(1), language: z.string().optional(), bodyParams: z.array(z.string().max(2000)).max(60).optional() }).optional(),
    leadId: z.string().uuid().optional(),
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.send, s.workspaceId, req);
    if (limited) return limited;
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success || (!parsed.data.text && !parsed.data.template)) throw new HttpError(400, "Add a number and a message or template.");
    const contact = toE164(parsed.data.to);
    if (parsed.data.text && contact && !(await activeHold(s.workspaceId, contact)) && (await aiMode(s.workspaceId)) === "auto") {
        throw new HttpError(409, "The AI is replying to this customer. Take over first (Pause AI), so you and the AI don't both answer.");
    }
    const res = await sendWhatsApp({ workspaceId: s.workspaceId, ...parsed.data, leadId: parsed.data.leadId ?? null, meta: { sent_by: s.email } });
    if (!res.ok) throw new HttpError(res.status, res.error);
    if (contact) await expireOpenDrafts(s.workspaceId, contact);
    return res;
});
