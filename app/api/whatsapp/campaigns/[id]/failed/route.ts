import { z } from "zod";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { ownCampaign } from "@/lib/whatsapp/campaign-admin";
import { updateEnrolment } from "@/lib/whatsapp/campaigns";
import { enrolmentReason } from "@/lib/whatsapp/failures";
import { leadsWithoutOptIn, sendingRules } from "@/lib/whatsapp/opt-in";
import { readInput } from '@/lib/validation/input';

/**
 * Failed leads of a WhatsApp campaign, and retrying them.
 *   GET  → each failed lead with the reason, what to do about it and the suggested wait before retrying,
 *          plus a count per kind of failure
 *   POST { ids?: campaign-lead ids, category?: kind of failure, after_hours: 0-720 } → retries the same
 *          step after that many hours. Numbers not on WhatsApp, opted-out numbers and stopped contacts
 *          are never retried. A finished campaign runs again for the retried leads.
 */
export const dynamic = "force-dynamic";

const NEVER_RETRY = new Set(["not_on_whatsapp", "marketing_opt_out", "handoff", "invalid"]);

export const GET = handle(async (_req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    await ownCampaign(s.workspaceId, id);
    const rows = await db.get<any[]>(`campaign_leads?campaign_id=${eq(id)}&status=eq.failed&select=*&order=updated_at.desc&limit=500`);
    const leadIds = [...new Set(rows.map((r) => r.lead_id))];
    const leads = leadIds.length
        ? await db.get<any[]>(`leads?id=in.(${leadIds.map(encodeURIComponent).join(",")})&select=id,first_name,last_name,company,phone_e164`)
        : [];
    const byId = new Map(leads.map((l) => [l.id, l]));
    const items = rows.map((r) => {
        const info = enrolmentReason(r);
        const lead = byId.get(r.lead_id);
        return {
            id: r.id,
            lead_id: r.lead_id,
            name: [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || null,
            company: lead?.company ?? null,
            phone: lead?.phone_e164 ?? null,
            step: r.current_step_order,
            category: info.category,
            reason: info.reason,
            guidance: info.guidance,
            suggested_retry_hours: info.retryAfterHours,
            can_retry: !NEVER_RETRY.has(info.category),
            failed_at: r.updated_at,
        };
    });
    const byCategory: Record<string, number> = {};
    for (const i of items) byCategory[i.category] = (byCategory[i.category] ?? 0) + 1;
    return { items, by_category: byCategory };
});

const Body = z.object({
    ids: z.array(z.string().uuid()).max(500).optional(),
    category: z.string().max(40).optional(),
    after_hours: z.number().min(0).max(720),
});

export const POST = handle(async (req, ctx) => {
    const s = await requireWhatsAppAccess();
    const { id } = await ctx.params;
    const camp = await ownCampaign(s.workspaceId, id);
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success || (!parsed.data.ids?.length && !parsed.data.category)) throw new HttpError(400, "Pick the failed leads to retry and when.");
    const { ids, category, after_hours } = parsed.data;
    if (category && NEVER_RETRY.has(category)) throw new HttpError(409, "These failures won't go through on a retry.");
    const rows = await db.get<any[]>(
        `campaign_leads?campaign_id=${eq(id)}&status=eq.failed&select=*${ids?.length ? `&id=in.(${ids.map(encodeURIComponent).join(",")})` : ""}${category ? `&failure_category=${eq(category)}` : ""}&limit=500`,
    );
    let retry = rows.filter((r) => !NEVER_RETRY.has(enrolmentReason(r).category));
    // a retry sends again, so it needs the same record of agreeing as a start does
    if ((await sendingRules(s.workspaceId)).requireOptIn) {
        const unrecorded = await leadsWithoutOptIn(s.workspaceId, retry.filter((r) => r.current_step_order === 1).map((r) => r.lead_id));
        retry = retry.filter((r) => !unrecorded.has(r.lead_id));
    }
    const at = new Date(Date.now() + after_hours * 3600_000).toISOString();
    const now = new Date().toISOString();
    for (const r of retry) {
        await updateEnrolment(`id=${eq(r.id)}&status=eq.failed`, {
            status: r.current_step_order > 1 ? "sent" : "pending",
            next_send_at: at,
            retry_count: 0,
            last_error: null,
            failure_code: null,
            failure_category: null,
            updated_at: now,
        });
    }
    // a campaign that finished with only failed leads left runs again for the retries
    if (retry.length && camp.status === "completed") await db.update(`campaigns?id=${eq(id)}`, { status: "active", updated_at: now });
    return { retried: retry.length, skipped: rows.length - retry.length, at, campaign_status: retry.length && camp.status === "completed" ? "active" : camp.status };
});
