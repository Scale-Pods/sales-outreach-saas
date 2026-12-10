"use client";

import { rangeQuery } from "@/lib/date-range";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { FaPhoneAlt } from "react-icons/fa";
import { ArrowUpRight, CreditCard, Sparkles, Users, Zap } from "lucide-react";
import { Button, Page, PageHeader } from "@/components/saas/ui";
import { getPlan } from "@/lib/saas/plans";
import { useWorkspacePlan } from "@/lib/platform/use-workspace-plan";

/**
 * One billing for the whole product. Plans, Razorpay subscription checkout, upgrades/downgrades,
 * invoices (GST), credits and the billing profile come from the billing engine (lib/email/billing,
 * app/api/email/razorpay/*, stored per workspace in Supabase). Prices are the shared price list
 * in lib/saas/plans.ts (same as the landing page). Voice usage is shown above it.
 */
const SupabaseBillingView = dynamic(() => import("@/components/email/SupabaseBillingView").then((m) => m.SupabaseBillingView), {
    ssr: false,
    loading: () => <div className="glass h-64 animate-pulse rounded-2xl" />,
});

export default function BillingPage() {
    const plan = useWorkspacePlan();
    const limits = getPlan(plan.planId ?? "basic").limits;
    const [real, setReal] = useState({ minutes: 0, calls: 0, agents: 0, numbers: 0 });
    useEffect(() => {
        const j = (u: string) => fetch(u, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        Promise.all([j(`/api/voice/stats?${rangeQuery({ preset: "1m" })}`), j("/api/voice/setup-status")]).then(([st, su]) =>
            setReal({ minutes: st?.totals?.talkMinutes ?? 0, calls: st?.totals?.calls ?? 0, agents: su?.deployed ?? 0, numbers: su?.numbers ?? 0 }),
        );
    }, []);

    // real voice usage from this workspace (Supabase call log + the tenant's Vapi account)
    const usage = [
        { label: "Voice minutes (last 30 days)", used: real.minutes, limit: limits.voiceMinutes, icon: FaPhoneAlt, color: "#8B5CF6" },
        { label: "AI agents deployed", used: real.agents, limit: limits.agents, icon: Sparkles, color: "#F59E0B" },
        { label: "Phone numbers", used: real.numbers, limit: limits.numbers, icon: Zap, color: "#3B82F6" },
        { label: "Calls placed (last 30 days)", used: real.calls, limit: Math.max(real.calls, 1), icon: Users, color: "#10B981", noLimit: true },
    ];

    return (
        <Page>
            <PageHeader
                icon={CreditCard}
                accent="#8B5CF6"
                eyebrow="Workspace · Billing"
                title="Plans & billing"
                description="One plan covers voice and email. Upgrade, track usage, manage your billing profile and download invoices. Payments are processed securely by Razorpay."
                actions={
                    <Button variant="secondary" size="sm" href="/dashboard/support#new-ticket" iconRight={ArrowUpRight}>
                        Billing help
                    </Button>
                }
            />

            <section className="space-y-3">
                <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-fg">
                    Voice usage {plan.planId ? `· ${plan.name} limits` : "· shown against Basic limits"}
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {usage.map((u) => {
                        const pct = Math.min(100, Math.round((u.used / u.limit) * 100));
                        return (
                            <div key={u.label} className="glass rounded-2xl p-4">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-[12px] font-medium" style={{ color: "var(--text-3)" }}>{u.label}</span>
                                    <u.icon size={14} style={{ color: u.color }} />
                                </div>
                                <p className="mt-2 text-[22px] font-semibold tabular-nums tracking-[-0.03em] text-fg">
                                    {u.used.toLocaleString("en-US")}
                                    {!u.noLimit && <span className="text-[12.5px] font-medium" style={{ color: "var(--text-3)" }}> / {u.limit.toLocaleString("en-US")}</span>}
                                </p>
                                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-tint/[0.07]">
                                    <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: pct > 85 ? "#EF4444" : u.color }} />
                                </div>
                                <p className="mt-2 text-[11.5px]" style={{ color: pct > 85 ? "rgb(var(--danger))" : "var(--text-3)" }}>{pct}% used</p>
                            </div>
                        );
                    })}
                </div>
            </section>

            <section className="email-app rounded-2xl border border-tint/[0.06] bg-canvas p-4 sm:p-6">
                <SupabaseBillingView />
            </section>
        </Page>
    );
}
