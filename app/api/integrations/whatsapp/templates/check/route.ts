import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { checkCopy } from "@/lib/whatsapp/copy-check";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { readInput } from '@/lib/validation/input';

/** POST the template's wording → an AI opinion on whether it reads as spam or risks Meta's review. Submits nothing. */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({ category: z.string().max(20), header: z.string().max(100).optional(), body: z.string().min(1).max(4096), footer: z.string().max(100).optional(), buttons: z.array(z.string().max(60)).max(10).optional() });

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.copyCheck, s.workspaceId, req);
    if (limited) return limited;
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Write the message first.");
    const out = await checkCopy(s.workspaceId, parsed.data);
    if ("error" in out) throw new HttpError(502, out.error);
    return out;
});
