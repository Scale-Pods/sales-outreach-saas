"use client";

import { useEffect, useState } from "react";
import type { PlanId } from "@/lib/saas/plans";

/**
 * The workspace's real subscription (Supabase workspace_subscriptions via the billing engine in
 * lib/email/billing), for the sidebar badge and the Billing page. Nothing is kept in the browser.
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

const TIER: Record<WorkspacePlan["slug"], PlanId | null> = { free: null, basic_monthly: "basic", pro_monthly: "growth", enterprise_monthly: "enterprise" };
const PAID = new Set(["active", "authenticated", "pending"]);

export function useWorkspacePlan(): WorkspacePlan {
    const [plan, setPlan] = useState<WorkspacePlan>({ loaded: false, slug: "free", planId: null, name: "Free", status: "free", paid: false });
    useEffect(() => {
        let alive = true;
        fetch("/api/email/billing/entitlements", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => {
                if (!alive || !j?.entitlements) return setPlan((p) => ({ ...p, loaded: true }));
                const e = j.entitlements;
                const slug = (e.effective_plan?.slug ?? "free") as WorkspacePlan["slug"];
                const status = String(e.subscription?.subscription_status ?? "free");
                setPlan({ loaded: true, slug, planId: TIER[slug] ?? null, name: e.effective_plan?.name ?? "Free", status, paid: slug !== "free" && PAID.has(status) });
            })
            .catch(() => alive && setPlan((p) => ({ ...p, loaded: true })));
        return () => {
            alive = false;
        };
    }, []);
    return plan;
}
