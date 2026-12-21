"use client";

import dynamic from "next/dynamic";
import { ArrowUpRight, CreditCard } from "lucide-react";
import { Button, Page, PageHeader } from "@/components/saas/ui";
import { useVoicePlan } from "@/lib/platform/use-voice-plan";
import { fmtLimit } from "@/lib/platform/plan-limits";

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
    const plan = useVoicePlan();
    const l = plan?.limits;
    const u = plan?.usage;
    const usage: [string, number, number][] =
        l && u
            ? [
                  [l.period === "total" ? "Voice campaigns" : "Voice campaigns running", u.campaigns, l.campaigns],
                  [l.period === "total" ? "Voice leads uploaded" : "Voice leads this month", u.leads, l.leads],
                  [l.period === "total" ? "Outgoing calls" : "Outgoing calls this month", u.calls, l.calls],
                  [l.period === "total" ? "Incoming calls" : "Incoming calls this month", u.inboundCalls, l.inboundCalls],
                  ["Voice agents", u.agents, l.agents],
                  ["Knowledge sources", u.knowledge, l.knowledgeSources < 0 ? -1 : l.knowledgeSources * 4],
                  ...(l.testCalls >= 0 ? ([["Test calls", u.testCalls, l.testCalls]] as [string, number, number][]) : ([["Ask AI this month", u.aiRewrites, l.aiRewrites]] as [string, number, number][])),
              ]
            : [];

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

            {l && (
                <section className="space-y-3">
                    <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-fg">Voice usage · {l.name} plan</h2>
                    <p className="text-[12.5px] text-fg-3">
                        Email usage is shown with your plan below. Call minutes are billed by your own Vapi and Twilio accounts.
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                        {usage.map(([label, used, max]) => {
                            const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
                            return (
                                <div key={label} className="glass rounded-2xl p-4">
                                    <span className="text-[12px] font-medium text-fg-3">{label}</span>
                                    <p className="mt-2 text-[22px] font-semibold tabular-nums tracking-[-0.03em] text-fg">
                                        {used.toLocaleString("en-IN")}
                                        <span className="text-[12.5px] font-medium text-fg-3"> / {fmtLimit(max)}</span>
                                    </p>
                                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-tint/[0.07]">
                                        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: pct > 85 ? "rgb(var(--danger))" : "rgb(var(--brand))" }} />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            <section className="email-app rounded-2xl border border-tint/[0.06] bg-canvas p-4 sm:p-6">
                <SupabaseBillingView />
            </section>
        </Page>
    );
}
