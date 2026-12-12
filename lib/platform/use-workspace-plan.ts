"use client";

import { useEffect, useState } from "react";
import type { PlanId } from "@/lib/saas/plans";
import { SLUG_OF_TIER, type Tier } from "./plan-limits";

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
        const get = (url: string) => fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        // the plan the server enforces, plus the subscription status for "Payment due"
        Promise.all([get("/api/voice/plan"), get("/api/email/billing/entitlements")]).then(([v, b]) => {
            if (!alive) return;
            const tier = v?.plan?.tier as Tier | undefined;
            if (!tier) return setPlan((p) => ({ ...p, loaded: true }));
            const billing = String(b?.entitlements?.subscription?.subscription_status ?? "free");
            const paid = tier !== "free";
            const status = !paid ? "free" : v.plan.source === "subscription" && PAID.has(billing) ? billing : "active";
            setPlan({ loaded: true, slug: SLUG_OF_TIER[tier] as WorkspacePlan["slug"], planId: tier === "free" ? null : tier, name: v.plan.limits.name, status, paid });
        });
        return () => {
            alive = false;
        };
    }, []);
    return plan;
}
