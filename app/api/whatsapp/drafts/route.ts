import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { decideDraft } from "@/lib/whatsapp/ai-drafts";
import { readInput } from '@/lib/validation/input';

/**
 * An AI reply that waits for a person.
 *   POST { id, action: "send", text? } → send it (edited, if text is given)
 *   POST { id, action: "dismiss" }     → drop it
 */
export const dynamic = "force-dynamic";

const Body = z.object({ id: z.string().uuid(), action: z.enum(["send", "dismiss"]), text: z.string().min(1).max(4096).optional() });

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.send, s.workspaceId, req);
    if (limited) return limited;
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Pick a draft and what to do with it.");
    const out = await decideDraft({ workspaceId: s.workspaceId, id: parsed.data.id, send: parsed.data.action === "send", text: parsed.data.text, email: s.email });
    if (!out.ok) throw new HttpError(out.status, out.error);
    return out;
});
