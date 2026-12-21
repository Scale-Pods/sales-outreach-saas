import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { connectWhatsAppNumber, exchangeSignupCode } from "@/lib/whatsapp/connect";
import { publicConnection } from "@/lib/whatsapp/connections";

/**
 * Finishes Meta's Embedded Signup popup (code + IDs from its postMessage), or a manual connect with a
 * permanent token the customer pasted. Owner or admin only.
 */
export const dynamic = "force-dynamic";

const Body = z.union([
    z.object({ code: z.string().min(1), waba_id: z.string().min(1), phone_number_id: z.string().min(1), business_id: z.string().optional() }),
    z.object({ manual: z.literal(true), access_token: z.string().min(20), waba_id: z.string().min(1), phone_number_id: z.string().min(1) }),
]);

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess({ admin: true });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Missing the sign-up code, WhatsApp account id or phone number id. Please connect again.");
    const b = parsed.data;
    const manual = "manual" in b;
    const accessToken = manual ? b.access_token.trim() : await exchangeSignupCode(b.code);
    const { connection, warnings } = await connectWhatsAppNumber({
        workspaceId: s.workspaceId,
        userId: s.userId,
        origin: new URL(req.url).origin,
        provider: manual ? "meta_manual" : "meta_embedded",
        accessToken,
        wabaId: b.waba_id.trim(),
        phoneNumberId: b.phone_number_id.trim(),
        businessId: manual ? null : b.business_id ?? null,
    });
    return { ok: connection.status === "active", connection: publicConnection(connection), warnings };
});
