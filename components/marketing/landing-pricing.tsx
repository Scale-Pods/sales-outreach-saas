import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { PLANS, inr } from "@/lib/saas/plans";
import { PLAN_LIMITS, TIERS, fmtLimit, type Tier } from "@/lib/platform/plan-limits";
import { EMAIL_PLAN_LIMITS } from "@/lib/platform/email-plan-limits";
import { ChannelPlans } from "./channel-plans";

function highlights(tier: Tier) {
    const l = PLAN_LIMITS[tier];
    const e = EMAIL_PLAN_LIMITS[tier];
    const per = l.period === "total" ? " in total" : " a month";
    const whatsapp = PLANS.find((p) => p.id === tier)?.limits.whatsapp;
    const s = (n: number) => (n === 1 ? "" : "s");
    return [
        `Voice: ${fmtLimit(l.calls)} outgoing + ${fmtLimit(l.inboundCalls)} incoming AI calls${per}`,
        `Voice: ${l.campaigns < 0 ? "unlimited" : l.campaigns} campaign${s(l.campaigns)}, ${l.agents < 0 ? "unlimited" : l.agents} agent${s(l.agents)}`,
        `Voice: up to ${l.callsPerLead} calls per lead over ${l.followUpDays} days`,
        l.aiAnalysis ? "Voice: Ask AI for scripts and call analysis" : "Voice: Ask AI for call scripts",
        l.callTransfer ? "Voice: transfer live calls to a human" : null,
        "Voice: Google Sheet sync for leads and results",
        `Email: ${fmtLimit(e.monthlyEmails)} emails a month`,
        `Email: ${e.inboxes} mailbox${e.inboxes === 1 ? "" : "es"}`,
        whatsapp ? `WhatsApp: ${fmtLimit(whatsapp)} messages (coming soon)` : "WhatsApp: on paid plans (coming soon)",
        `${l.users} user${s(l.users)}`,
    ].filter(Boolean);
}

/** Pricing on the landing page: the four plans, then what is in each. */
export function LandingPricing() {
    return (
        <section id="pricing" className="relative border-t border-tint/[0.06] px-4 py-20 sm:px-8 sm:py-24 lg:px-12">
            <div className="mx-auto max-w-[1720px]">
                <div className="text-center">
                    <h2 className="text-[30px] font-semibold tracking-[-0.04em] text-fg sm:text-[40px]">Simple pricing</h2>
                    <p className="mt-3 text-[14px] text-fg-3">One plan for AI voice, email and WhatsApp. Start free, no card needed.</p>
                </div>

                <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {TIERS.map((tier) => {
                        const paid = PLANS.find((p) => p.id === tier);
                        return (
                            <div key={tier} className={`glass flex flex-col rounded-2xl p-6 ${paid?.featured ? "!border-brand" : ""}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <h3 className="text-[17px] font-semibold text-fg">{PLAN_LIMITS[tier].name}</h3>
                                    {paid?.featured && <span className="rounded-full bg-brand/10 px-2.5 py-1 text-[11px] font-medium text-brand">Most popular</span>}
                                </div>
                                <p className="mt-4 text-fg">
                                    <span className="text-[34px] font-semibold tracking-[-0.04em]">{inr(paid?.monthly ?? 0)}</span>
                                    <span className="text-[13px] text-fg-3"> / month</span>
                                </p>
                                <ul className="mt-5 flex flex-1 flex-col gap-2.5">
                                    {highlights(tier).map((h) => (
                                        <li key={h} className="flex items-start gap-2 text-[13px] text-fg-2">
                                            <Check size={15} className="mt-0.5 shrink-0 text-success" />
                                            {h}
                                        </li>
                                    ))}
                                </ul>
                                <Link href="/#login-form" className={`sp-btn mt-6 w-full ${paid?.featured ? "sp-btn-primary" : "sp-btn-secondary"}`}>
                                    {paid ? "Get started" : "Start free"} <ArrowRight size={14} />
                                </Link>
                            </div>
                        );
                    })}
                </div>

                <h3 className="mb-4 mt-14 text-[20px] font-semibold tracking-[-0.025em] text-fg">Compare plans</h3>
                <ChannelPlans />
                <p className="mt-3 text-center text-[12px] text-fg-3">Call minutes are billed to your own calling provider accounts.</p>
                <p className="mt-4 text-center text-[13px]">
                    <Link href="/pricing" className="font-semibold text-brand hover:underline">
                        See full pricing and annual billing
                    </Link>
                </p>
            </div>
        </section>
    );
}
