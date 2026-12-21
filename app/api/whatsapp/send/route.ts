import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { sendWhatsApp } from "@/lib/whatsapp/send";

/**
 * One WhatsApp message from the messages page: free text inside the 24-hour window, or an approved template.
 * Uses the workspace's own number, or ScalePods' line when none is connected.
 */
export const dynamic = "force-dynamic";

const Body = z.object({
    to: z.string().min(6).max(32),
    text: z.string().min(1).max(4096).optional(),
    template: z.object({ name: z.string().min(1), language: z.string().optional(), bodyParams: z.array(z.string()).max(10).optional() }).optional(),
    leadId: z.string().uuid().optional(),
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success || (!parsed.data.text && !parsed.data.template)) throw new HttpError(400, "Add a number and a message or template.");
    const res = await sendWhatsApp({ workspaceId: s.workspaceId, ...parsed.data, leadId: parsed.data.leadId ?? null });
    if (!res.ok) throw new HttpError(res.status, res.error);
    return res;
});
