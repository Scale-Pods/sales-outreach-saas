"use client";

import Link from "next/link";
import { Sparkles } from "lucide-react";
import type { useVoicePlan } from "@/lib/platform/use-voice-plan";

/** How many Ask AI updates the plan includes, how many are used and when they renew, with the way to get more. */
export function AiUpdatesCounter({ plan }: { plan: ReturnType<typeof useVoicePlan> }) {
    if (!plan || plan.limits.aiRewrites <= 0) return null;
    const max = plan.limits.aiRewrites;
    const used = Math.min(plan.usage.aiRewrites, Math.max(max, plan.usage.aiRewrites));
    const left = Math.max(0, max - used);
    const share = Math.min(100, (used / max) * 100);
    const out = left === 0;
    const low = !out && share >= 80;
    const resets = plan.limits.period === "month" && plan.period?.resetsAt ? new Date(plan.period.resetsAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : null;
    return (
        <div className="rounded-lg border px-3 py-2" style={{ borderColor: out ? "rgba(239,68,68,0.45)" : low ? "rgba(245,158,11,0.5)" : "var(--line)" }}>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px]">
                <span className="flex items-center gap-1.5 font-semibold text-fg">
                    <Sparkles size={12} className="text-violet2" /> Ask AI updates
                </span>
                <span className="tabular-nums text-fg">
                    {used.toLocaleString("en-IN")} of {max.toLocaleString("en-IN")} used · <b>{left.toLocaleString("en-IN")} left</b>
                </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-tint/[0.08]" role="progressbar" aria-label="Ask AI updates used" aria-valuenow={Math.round(share)} aria-valuemin={0} aria-valuemax={100}>
                <div className={`h-full rounded-full ${out ? "bg-danger" : low ? "bg-warning" : "bg-brand"}`} style={{ width: `${share}%` }} />
            </div>
            <p className="mt-1.5 text-[11.5px] text-fg-3">
                {out ? "You have used all of them. You can still edit the prompt by hand, or " : low ? "Running low. " : "Used by the prompt writer and the call-analysis helper. "}
                {resets ? `${out ? "they come back" : "Renews"} on ${resets}. ` : ""}
                {plan.tier !== "enterprise" && (
                    <Link href="/dashboard/billing" className="font-semibold text-brand hover:underline">
                        {out ? "upgrade for more" : "Upgrade for more"}
                    </Link>
                )}
            </p>
        </div>
    );
}
