import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { storage } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { CHAT_BUCKET, MEDIA_TYPES, mediaProblem } from "@/lib/whatsapp/media-rules";
import { newMediaPath } from "@/lib/whatsapp/media";
import { readInput } from '@/lib/validation/input';

/**
 * POST { type, size } → where the browser uploads a file to attach in a chat. It goes straight to
 * private storage (the server's own request limit is about 4 MB), then /api/whatsapp/send sends it.
 */
export const dynamic = "force-dynamic";

const Body = z.object({ type: z.string().max(120), size: z.number().int().nonnegative() });

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.chatMedia, s.workspaceId, req);
    if (limited) return limited;
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Choose a file to attach.");
    const problem = mediaProblem(parsed.data.type, parsed.data.size);
    if (problem) throw new HttpError(400, problem);
    const path = newMediaPath(s.workspaceId, parsed.data.type);
    let uploadUrl: string;
    try {
        uploadUrl = await storage.signedUploadUrl(CHAT_BUCKET, path);
    } catch {
        throw new HttpError(503, "To send files, run 20270110_whatsapp_optin_inbox_clicks.sql in Supabase first.");
    }
    return { path, uploadUrl, kind: MEDIA_TYPES[parsed.data.type].kind };
});
