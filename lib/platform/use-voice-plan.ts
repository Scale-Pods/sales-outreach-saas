"use client";

import { useEffect, useState } from "react";
import type { PlanSummary } from "./plan-summary";

/** The workspace's plan and usage. null while loading, or when there is no real workspace. */
export function useVoicePlan(refresh: unknown = 0): Omit<PlanSummary, "note"> | null {
    const [plan, setPlan] = useState<Omit<PlanSummary, "note"> | null>(null);
    useEffect(() => {
        let alive = true;
        fetch("/api/voice/plan", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => alive && j?.plan?.limits && setPlan(j.plan))
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [refresh]);
    return plan;
}
