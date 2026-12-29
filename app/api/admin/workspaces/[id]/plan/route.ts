import { linesCeiling } from "@/lib/platform/plan-limits";
import { getStack } from "@/lib/voice/profile";
import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { createAdminClient } from "@/lib/email/supabase/admin";
import { syncWorkspaceQuotasRow } from "@/lib/email/billing/quotas";
import { auditAdmin } from "@/lib/admin/server";
import { requirePortalAdmin } from "@/lib/admin/portal-auth";
import { planSummary } from "@/lib/platform/plan-summary";
import { planFor } from "@/lib/platform/plan";
import { syncCompanyTierOfWorkspace } from "@/lib/platform/domain-tier";
import { PLAN_LIMITS, SLUG_OF_TIER, TIERS, type Tier } from "@/lib/platform/plan-limits";
import type { BillingPlanSlug } from "@/lib/email/billing/plans";

type Ctx = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** "No end date" is stored as a date far away, because the table requires one. */
const FOREVER_DAYS = 36_500;

async function workspaceId(ctx: Ctx) {
    const id = (await ctx.params).id;
    if (!UUID.test(id) || !(await db.get<unknown[]>(`workspaces?id=${eq(id)}&select=id`)).length) throw new HttpError(404, "Workspace not found");
    return id;
}

export const GET = handle(async (_req, ctx: Ctx) => {
    await requirePortalAdmin();
    return { plan: await planSummary(await workspaceId(ctx)) };
});

/**
 * Puts a workspace on any plan, or hands it back to its own billing.
 *   { tier: "free" | "basic" | "growth" | "enterprise", days?: number | null, note?: string }
 *   { tier: null }   → remove the developer setting
 */
export const PUT = handle(async (req, ctx: Ctx) => {
    const admin = await requirePortalAdmin();
    const id = await workspaceId(ctx);
    const b = (await req.json().catch(() => ({}))) as { tier?: Tier | null; days?: number | null; note?: string };
    if (b.tier !== null && !TIERS.includes(b.tier as Tier)) throw new HttpError(400, "Choose a plan.");
    const days = b.days ? Math.round(Number(b.days)) : FOREVER_DAYS;
    if (!(days >= 1 && days <= FOREVER_DAYS)) throw new HttpError(400, "Choose how long the plan lasts.");
    if (!UUID.test(admin.userId)) throw new HttpError(400, "Sign out and in again, then retry.");

    const before = (await planFor(id)).tier;
    const table = () => createAdminClient().schema("ops").from("admin_entitlement_overrides");
    // one developer setting per workspace: the new one replaces what was there
    const removed = await table().delete().eq("workspace_id", id);
    if (removed.error) throw new HttpError(502, `Could not change the plan: ${removed.error.message}`);
    if (b.tier) {
        const added = await table().insert({
            workspace_id: id,
            plan_tier: SLUG_OF_TIER[b.tier],
            expires_at: new Date(Date.now() + days * 864e5).toISOString(),
            reason: String(b.note || "").trim().slice(0, 300) || "Set from the developer portal",
            granted_by: admin.userId,
        });
        if (added.error) throw new HttpError(502, `Could not change the plan: ${added.error.message}`);
    }

    const now = await planFor(id);
    // how many accounts the company's e-mail domain may have follows the plan too
    await syncCompanyTierOfWorkspace(id);
    // e-mail channel quotas and calls-at-once follow the new plan immediately
    await syncWorkspaceQuotasRow(id, SLUG_OF_TIER[now.tier] as BillingPlanSlug).catch((e) => console.error("[plan] quota sync", e));
    const ceiling = linesCeiling(now.limits, await getStack(id));
    const lines = Math.min(4, ceiling);
    await db.update(`workspace_voice_settings?workspace_id=${eq(id)}&max_concurrent=gt.${ceiling}`, { max_concurrent: ceiling });
    await db.update(`workspace_voice_settings?workspace_id=${eq(id)}&max_concurrent=lt.${lines}`, { max_concurrent: lines });
    await auditAdmin(admin, id, "admin.plan.set", { type: "workspace", id, metadata: { from: before, to: now.tier, days: b.tier ? (b.days ?? null) : null, note: b.note ?? null } });
    return { plan: await planSummary(id) };
});
