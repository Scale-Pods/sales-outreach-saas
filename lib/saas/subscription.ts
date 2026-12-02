"use client";

import { usePersistentState } from "./store";
import type { Cycle, PlanId } from "./plans";

export type Invoice = { id: string; date: string; planId: PlanId; cycle: Cycle; amount: number; paymentId: string; status: "paid" };

export type Subscription = {
    planId: PlanId;
    cycle: Cycle;
    status: "trial" | "active";
    trialEndsAt: string;
    renewsAt: string;
    invoices: Invoice[];
};

const trialEnd = () => new Date(Date.now() + 14 * 86400000).toISOString();

export function useSubscription() {
    const [sub, patch, , hydrated] = usePersistentState<Subscription>("billing.subscription", {
        planId: "growth",
        cycle: "monthly",
        status: "trial",
        trialEndsAt: trialEnd(),
        renewsAt: "",
        invoices: [],
    });
    const trialDaysLeft = Math.max(0, Math.ceil((new Date(sub.trialEndsAt).getTime() - Date.now()) / 86400000));
    return { sub, patch, hydrated, trialDaysLeft };
}
