import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { saveSendingRules, sendingRules } from "@/lib/whatsapp/opt-in";

/** The workspace's two sending rules: ask for a record of agreeing, and protect a poorly rated number. */
export const dynamic = "force-dynamic";

const Body = z.object({ requireOptIn: z.boolean(), protectRating: z.boolean() });

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    return sendingRules(s.workspaceId);
});

export const PUT = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Choose both settings.");
    await saveSendingRules(s.workspaceId, parsed.data, s.userId);
    return parsed.data;
});
