import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { sendWhatsApp } from "@/lib/whatsapp/send";
import { activeHold, releaseHold, setHold } from "@/lib/whatsapp/holds";
import { TAKE_OVER_DAYS } from "@/lib/whatsapp/chat";
import { aiMode } from "@/lib/whatsapp/ai-reply";
import { expireOpenDrafts } from "@/lib/whatsapp/ai-drafts";
import { toE164 } from "@/lib/whatsapp/meta";
import { MEDIA_TYPES, type ChatMedia } from "@/lib/whatsapp/media-rules";
import { ownsMediaPath } from "@/lib/whatsapp/media";
import { readInput } from '@/lib/validation/input';

/**
 * One WhatsApp message from the messages page: free text inside the 24-hour window, or an approved template.
 * Uses the workspace's own number, or ScalePods' line when none is connected.
 * While the AI sends replies on its own, a person takes over first, so the two never answer the same
 * customer at once: the Conversations page sends `takeOver`, which pauses the AI for that chat and then
 * sends. Each message records who sent it, and an AI reply still waiting goes out of date.
 */
export const dynamic = "force-dynamic";

const Body = z.object({
    to: z.string().min(6).max(32),
    text: z.string().min(1).max(4096).optional(),
    template: z.object({ name: z.string().min(1), language: z.string().optional(), bodyParams: z.array(z.string().max(2000)).max(60).optional() }).optional(),
    leadId: z.string().uuid().optional(),
    /** a file uploaded through /api/whatsapp/media */
    media: z.object({ path: z.string().min(1).max(200), mime: z.string().min(1).max(120), filename: z.string().max(240).optional(), caption: z.string().max(1024).optional() }).optional(),
    takeOver: z.boolean().optional(),
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.send, s.workspaceId, req);
    if (limited) return limited;
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success || (!parsed.data.text && !parsed.data.template && !parsed.data.media)) throw new HttpError(400, "Add a number and a message or template.");
    const contact = toE164(parsed.data.to);
    const { takeOver, media, ...message } = parsed.data;
    let file: ChatMedia | undefined;
    if (media) {
        const rule = MEDIA_TYPES[media.mime];
        if (!rule || !ownsMediaPath(s.workspaceId, media.path)) throw new HttpError(400, "Attach the file again.");
        file = { kind: rule.kind, path: media.path, mime: media.mime, filename: media.filename ?? null, caption: media.caption?.trim() || null };
    }
    const aiAnswers = Boolean((message.text || file) && contact) && !(await activeHold(s.workspaceId, contact!)) && (await aiMode(s.workspaceId)) === "auto";
    if (aiAnswers && !takeOver) {
        throw new HttpError(409, "The AI is replying to this customer. Take over first, so you and the AI don't both answer.");
    }
    if (aiAnswers) await setHold({ workspaceId: s.workspaceId, contact: contact!, days: TAKE_OVER_DAYS, reason: "Replied by hand", userId: s.userId, userEmail: s.email, leadId: message.leadId ?? null });
    const res = await sendWhatsApp({ workspaceId: s.workspaceId, ...message, media: file, leadId: message.leadId ?? null, meta: { sent_by: s.email } });
    if (!res.ok) {
        // nothing went out, so the chat stays with the AI
        if (aiAnswers) await releaseHold(s.workspaceId, contact!).catch(() => undefined);
        throw new HttpError(res.status, res.error);
    }
    if (contact) await expireOpenDrafts(s.workspaceId, contact);
    return res;
});
