import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { enrolLeads, ownCampaign } from "@/lib/whatsapp/campaign-admin";
import { describeFailure } from "@/lib/whatsapp/failures";

/**
 * GET  ?status=all|pending|queued|sent|replied|unsubscribed|failed&limit=50&offset=0
 *      → paged enrolled leads for the campaign View drawer, with plain-word failure reasons.
 * POST { all: true } | { list_id } | { lead_ids[] } → adds leads with a WhatsApp number to the campaign.
 * Opted-out numbers, leads without a number and leads already in it are skipped and counted.
 */
export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set(["pending", "queued", "sent", "replied", "unsubscribed", "failed"]);

export const GET = handle(async (req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    await ownCampaign(s.workspaceId, id);

    const url = new URL(req.url);
    const statusParam = (url.searchParams.get("status") || "all").toLowerCase();
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 50));
    const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset")) || 0));

    const statusFilter = ALLOWED_STATUSES.has(statusParam) ? `&status=eq.${statusParam}` : "";
    const [rows, total] = await Promise.all([
        db.get<any[]>(
            `campaign_leads?campaign_id=${eq(id)}${statusFilter}&select=*&order=updated_at.desc&limit=${limit}&offset=${offset}`,
        ),
        db.count(`campaign_leads?campaign_id=${eq(id)}${statusFilter}`),
    ]);

    const leadIds = [...new Set(rows.map((r) => r.lead_id).filter(Boolean))];
    const leads = leadIds.length
        ? await db.get<any[]>(
              `leads?id=in.(${leadIds.map(encodeURIComponent).join(",")})&select=id,first_name,last_name,company,phone_e164,email`,
          )
        : [];
    const byId = new Map(leads.map((l) => [l.id, l]));

    const items = rows.map((r) => {
        const lead = byId.get(r.lead_id);
        let errorReason: string | null = null;
        let errorGuidance: string | null = null;
        if (r.last_error || r.failure_code) {
            if (r.failure_category === "handoff") {
                errorReason = r.last_error || "Stopped by a person.";
                errorGuidance = "Lift the handoff on the conversation to send again.";
            } else {
                const info = describeFailure(r.failure_code ?? null, r.last_error);
                errorReason = info.reason;
                errorGuidance = info.guidance;
            }
        }
        return {
            id: r.id,
            lead_id: r.lead_id,
            name: [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || null,
            company: lead?.company ?? null,
            phone: lead?.phone_e164 ?? null,
            email: lead?.email ?? null,
            status: r.status,
            step: r.current_step_order,
            next_send_at: r.next_send_at ?? null,
            sent_at: r.sent_at ?? null,
            updated_at: r.updated_at ?? null,
            failure_category: r.failure_category ?? null,
            error_reason: errorReason,
            error_guidance: errorGuidance,
        };
    });

    return {
        items,
        total,
        limit,
        offset,
        has_more: offset + items.length < total,
    };
});

const Body = z.union([
    z.object({ all: z.literal(true) }),
    z.object({ list_id: z.string().uuid() }),
    z.object({ lead_ids: z.array(z.string().uuid()).min(1).max(5000) }),
]);

export const POST = handle(async (req, ctx) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.campaignEnrol, s.workspaceId, req);
    if (limited) return limited;
    const { id } = await ctx.params;
    const camp = await ownCampaign(s.workspaceId, id);
    if (camp.status === "completed") throw new HttpError(409, "This campaign has finished.");
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Pick the leads to add.");
    return enrolLeads(s.workspaceId, id, parsed.data as any);
});
