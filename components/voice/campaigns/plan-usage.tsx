"use client";

import Link from "next/link";
import type { useVoicePlan } from "@/lib/platform/use-voice-plan";

/** How much of the plan is used and left: calls, leads and campaigns. */
export function PlanUsage({ plan }: { plan: NonNullable<ReturnType<typeof useVoicePlan>> }) {
    const { limits: l, usage: u } = plan;
    const month = l.period === "month" ? " this month" : "";
    const rows: [string, number, number][] = [
        [`Outgoing calls${month}`, u.calls, l.calls],
        [`Incoming calls${month}`, u.inboundCalls, l.inboundCalls],
        [`Leads added${month}`, u.leads, l.leads],
        [l.period === "month" ? "Campaigns running" : "Campaigns", u.campaigns, l.campaigns],
    ];
    return (
        <div className="glass rounded-2xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[13px] font-semibold text-fg">
                    {l.name} plan
                    {l.period === "month" && plan.period?.resetsAt && <span className="ml-2 text-[11.5px] font-normal text-fg-3">Allowance renews on {new Date(plan.period.resetsAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>}
                </p>
                <Link href="/dashboard/billing" className="text-[12px] font-semibold text-brand hover:underline">
                    Upgrade
                </Link>
            </div>
            <div className="mt-3 grid gap-4 sm:grid-cols-3">
                {rows.map(([label, used, max]) => {
                    const share = max > 0 ? Math.min(100, (used / max) * 100) : 0;
                    return (
                        <div key={label}>
                            <div className="flex items-baseline justify-between gap-2 text-[12px]">
                                <span className="text-fg-2">{label}</span>
                                <span className="tabular-nums text-fg">
                                    {used.toLocaleString("en-IN")} / {max < 0 ? "Unlimited" : max.toLocaleString("en-IN")}
                                </span>
                            </div>
                            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-tint/[0.08]" role="progressbar" aria-label={label} aria-valuenow={Math.round(share)} aria-valuemin={0} aria-valuemax={100}>
                                <div className={`h-full rounded-full ${share >= 90 ? "bg-danger" : "bg-brand"}`} style={{ width: `${share}%` }} />
                            </div>
                            {max >= 0 && <p className="mt-1 text-[11.5px] text-fg-3">{Math.max(0, max - used).toLocaleString("en-IN")} left</p>}
                        </div>
                    );
                })}
            </div>
            <p className="mt-3 text-[12px] text-fg-3">Split your calls any way you like: 100 calls can be 100 leads once, 50 leads twice or 20 leads five times.</p>
        </div>
    );
}
