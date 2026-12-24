import { handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { ownCampaign } from "@/lib/whatsapp/campaign-admin";
import { computeDeliveryFunnel, type FunnelMessageRow } from "@/lib/whatsapp/funnel";

/** GET → delivery funnel (sent, delivered, read, replied, failed by Meta reason) for one WhatsApp campaign. */
export const dynamic = "force-dynamic";

export const GET = handle(async (_req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    await ownCampaign(s.workspaceId, id);

    const rows = await db
        .get<FunnelMessageRow[]>(
            `channel_messages?workspace_id=${eq(s.workspaceId)}&channel=eq.whatsapp&campaign_id=${eq(id)}&select=direction,status,error,meta&limit=10000`,
        )
        .catch(() => [] as FunnelMessageRow[]);

    return { funnel: computeDeliveryFunnel(rows) };
});
