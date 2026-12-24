"use client";

import { useEffect, useState } from "react";
import type { PlanId } from "@/lib/saas/plans";
import { cachedFetchJson } from "@/lib/email/client-cache";
import { PLAN_LIMITS, SLUG_OF_TIER, TIER_OF_SLUG, type Tier } from "./plan-limits";

/**
 * The workspace's plan (lib/platform/plan.ts: developer setting or subscription), for the sidebar
 * badge and the Billing page. Nothing is kept in the browser.
 */
export type WorkspacePlan = {
    loaded: boolean;
    slug: "free" | "basic_monthly" | "pro_monthly" | "enterprise_monthly";
    /** Same tier in the shared price list (lib/saas/plans.ts); null on the free tier. */
    planId: PlanId | null;
    name: string;
    status: string;
    paid: boolean;
};

const PAID = new Set(["active", "authenticated", "pending"]);

export function useWorkspacePlan(): WorkspacePlan {
    const [plan, setPlan] = useState<WorkspacePlan>({ loaded: false, slug: "free", planId: null, name: "Free", status: "free", paid: false });
    useEffect(() => {
        let alive = true;
        // the same two reads are shared by the sidebar, the billing page and the email pages
        const load = (force = false) => {
            const get = (url: string) => cachedFetchJson(url, { force }).catch(() => null);
            // the plan the server enforces, plus the subscription status for "Payment due"
            Promise.all([get("/api/voice/plan"), get("/api/email/billing/entitlements")]).then(([v, b]) => {
                if (!alive) return;
                const bSlug = b?.entitlements?.effective_plan?.slug as string | undefined;
                const vTier = v?.plan?.tier as Tier | undefined;
                const tier = vTier ?? (bSlug ? TIER_OF_SLUG[bSlug] : undefined);
                if (!tier) return setPlan((p) => ({ ...p, loaded: true }));
                const billing = String(b?.entitlements?.subscription?.subscription_status ?? "free");
                const paid = tier !== "free";
                const status = !paid ? "free" : (v?.plan?.source === "subscription" || !vTier) && PAID.has(billing) ? billing : "active";
                const name = v?.plan?.limits?.name ?? PLAN_LIMITS[tier].name;
                setPlan({ loaded: true, slug: SLUG_OF_TIER[tier] as WorkspacePlan["slug"], planId: tier === "free" ? null : tier, name, status, paid });
            });
        };
        load();
        const onUpdated = () => load(true);
        window.addEventListener("scalepods:plan-updated", onUpdated);
        return () => {
            alive = false;
            window.removeEventListener("scalepods:plan-updated", onUpdated);
        };
    }, []);
    return plan;
}
