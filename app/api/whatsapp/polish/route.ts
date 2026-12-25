import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { DAILY_LIMIT_MESSAGE, takeAiTurn } from "@/lib/whatsapp/ai-limits";
import { POLISH_MAX_CHARS, polishReply } from "@/lib/whatsapp/polish";
import { toE164 } from "@/lib/whatsapp/meta";
import { readInput } from '@/lib/validation/input';

/** POST { to, text } → { text } : the person's own typed message, rewritten. Sends nothing. */
export const dynamic = "force-dynamic";

const Body = z.object({ to: z.string().min(6).max(32), text: z.string().trim().min(1).max(4096) });

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.aiDraft, s.workspaceId, req);
    if (limited) return limited;
    const parsed = Body.safeParse(await readInput(req, null));
    const contact = parsed.success ? toE164(parsed.data.to) : null;
    if (!parsed.success || !contact) throw new HttpError(400, "Type a message first.");
    if (parsed.data.text.length > POLISH_MAX_CHARS) throw new HttpError(413, `Polish works on up to ${POLISH_MAX_CHARS} characters at a time.`);
    if (!(await takeAiTurn(s.workspaceId, "assist")).ok) throw new HttpError(429, DAILY_LIMIT_MESSAGE);
    const res = await polishReply(s.workspaceId, contact, parsed.data.text);
    if (!res.ok) throw new HttpError(409, res.error);
    return { text: res.text };
});
