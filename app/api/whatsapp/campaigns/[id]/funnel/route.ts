import { handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { ownCampaign } from "@/lib/whatsapp/campaign-admin";
import { computeDeliveryFunnel, computeVersionResults, type FunnelMessageRow } from "@/lib/whatsapp/funnel";
import { campaignClicks } from "@/lib/whatsapp/clicks";

/** GET → delivery funnel (sent, delivered, read, replied, failed by Meta reason), how many people clicked,
 *  and how each version of an A/B step did, for one WhatsApp campaign. */
export const dynamic = "force-dynamic";

export const GET = handle(async (_req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    await ownCampaign(s.workspaceId, id);

    // PostgREST answers at most 1,000 rows at a time
    const rows: FunnelMessageRow[] = [];
    for (let offset = 0; offset < 50_000; offset += 1000) {
        const page = await db
            .get<FunnelMessageRow[]>(`channel_messages?workspace_id=${eq(s.workspaceId)}&channel=eq.whatsapp&campaign_id=${eq(id)}&select=direction,status,error,meta,contact,campaign_lead_id&order=id.asc&limit=1000&offset=${offset}`)
            .catch(() => [] as FunnelMessageRow[]);
        rows.push(...page);
        if (page.length < 1000) break;
    }

    const [clicks, repliedRows] = await Promise.all([
        campaignClicks(id),
        db
            .get<{ id: string }[]>(`campaign_leads?campaign_id=${eq(id)}&status=eq.replied&select=id&limit=10000`)
            .catch(() => [] as { id: string }[]),
    ]);
    const repliedLeadIds = repliedRows.map((r) => r.id);
    return {
        funnel: computeDeliveryFunnel(rows, { repliedLeads: repliedLeadIds.length }),
        clicked: new Set(clicks.map((c) => c.contact)).size,
        versions: computeVersionResults(rows, clicks, repliedLeadIds),
    };
});
