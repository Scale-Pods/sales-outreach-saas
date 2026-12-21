import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { enrolLeads, ownCampaign } from "@/lib/whatsapp/campaign-admin";

/**
 * POST { all: true } | { list_id } | { lead_ids[] } → adds leads with a WhatsApp number to the campaign.
 * Opted-out numbers, leads without a number and leads already in it are skipped and counted.
 */
export const dynamic = "force-dynamic";

const Body = z.union([
    z.object({ all: z.literal(true) }),
    z.object({ list_id: z.string().uuid() }),
    z.object({ lead_ids: z.array(z.string().uuid()).min(1).max(5000) }),
]);

export const POST = handle(async (req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    const camp = await ownCampaign(s.workspaceId, id);
    if (camp.status === "completed") throw new HttpError(409, "This campaign has finished.");
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Pick the leads to add.");
    return enrolLeads(s.workspaceId, id, parsed.data as any);
});
