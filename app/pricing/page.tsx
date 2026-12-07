"use client";

import { useState } from "react";
import Link from "next/link";
import { PublicShell } from "@/components/marketing/public-shell";
import { PLANS as SAAS_PLANS } from "@/lib/saas/plans";
import {
    ArrowRight,
    Check,
    ChevronDown,
    CreditCard,
    Headphones,
    Minus,
    RefreshCw,
    ShieldCheck,
    Sparkles,
    Users,
} from "lucide-react";

const BLUE = "#0066FF";
const GREEN = "#00C48C";

type Plan = {
    name: string;
    tagline: string;
    monthly: number;
    annual: number;
    featured?: boolean;
    cta: string;
    features: string[];
};

const PLANS: Plan[] = SAAS_PLANS.map((p) => ({
    name: p.name,
    tagline: p.tagline,
    monthly: p.monthly,
    annual: p.yearlyMonthly,
    featured: p.featured,
    cta: "Start 14-day free trial",
    features: p.features,
}));

const fmt = (n: number) => `₹${n.toLocaleString("en-IN")}`;

const n = (v: number) => v.toLocaleString("en-IN");
const [B, G, E] = SAAS_PLANS;
const COMPARISON: { label: string; values: [string | boolean, string | boolean, string | boolean] }[] = [
    { label: "Sending mailboxes", values: [n(B.limits.mailboxes), n(G.limits.mailboxes), n(E.limits.mailboxes)] },
    { label: "Emails / month", values: [n(B.limits.emails), n(G.limits.emails), n(E.limits.emails)] },
    { label: "WhatsApp messages / month", values: [n(B.limits.whatsapp), n(G.limits.whatsapp), n(E.limits.whatsapp)] },
    { label: "Voice minutes / month", values: [n(B.limits.voiceMinutes), n(G.limits.voiceMinutes), n(E.limits.voiceMinutes)] },
    { label: "Voice agents & numbers", values: [String(B.limits.agents), String(G.limits.agents), String(E.limits.agents)] },
    { label: "AI replies / month", values: [n(B.limits.aiReplies), n(G.limits.aiReplies), n(E.limits.aiReplies)] },
    { label: "Knowledge base & reply triggers", values: [true, true, true] },
    { label: "Webhooks & API (n8n, Zapier)", values: [false, true, true] },
    { label: "Import Vapi / Sarvam / DialNexa agents", values: [false, true, true] },
    { label: "Voice sentiment analysis", values: [false, true, true] },
    { label: "Built-in sales CRM & AI reply copilot", values: [false, true, true] },
    { label: "SSO, roles & audit logs", values: [false, false, true] },
    { label: "Team seats", values: [String(B.limits.seats), String(G.limits.seats), String(E.limits.seats)] },
    { label: "Support", values: ["Email", "Priority", "Dedicated CSM"] },
];

const FAQS = [
    {
        q: "Can I try ScalePods before paying?",
        a: "Yes. Every paid plan starts with a 14-day free trial with full access to the plan's features. No credit card is required to begin, and you can cancel from your workspace settings at any time before the trial ends.",
    },
    {
        q: "What happens when I switch from monthly to annual billing?",
        a: "Annual plans are billed once per year and include a discount of roughly 20% compared with paying month to month. Switching takes effect at your next renewal, and the toggle above always shows the effective monthly price.",
    },
    {
        q: "How are email sends counted?",
        a: "One delivered email in a sequence counts as one send. Opens, replies and follow-up steps are included in the same allowance, and unused sends do not roll over to the following month.",
    },
    {
        q: "Do WhatsApp and voice use the same allowance as email?",
        a: "No. WhatsApp conversations and voice minutes are tracked separately so you can forecast costs clearly. Basic includes 100 voice minutes, Growth 1,000 and Enterprise 5,000 per month, with top-ups available.",
    },
    {
        q: "Can I change plans or cancel later?",
        a: "Absolutely. Upgrade, downgrade or cancel from your billing settings at any time. Changes apply at the start of your next billing cycle, and your lead and sequence data stays available for export.",
    },
    {
        q: "Do you offer custom agreements for larger teams?",
        a: "Yes. Beyond the Enterprise plan we offer custom seat counts, security reviews, onboarding and invoicing. Contact our team and we will put together a proposal around your workflow and volume.",
    },
];

function CellValue({ value }: { value: string | boolean }) {
    if (value === true) {
        return <Check size={16} style={{ color: GREEN }} aria-label="Included" />;
    }
    if (value === false) {
        return <Minus size={15} style={{ color: "rgba(235,238,245,0.25)" }} aria-label="Not included" />;
    }
    return <span className="text-[13px] text-white/75">{value}</span>;
}

export default function PricingPage() {
    const [annual, setAnnual] = useState(false);

    return (
        <PublicShell>
        <div className="mx-auto w-full max-w-[1720px] px-4 pb-24 pt-16 sm:px-8 sm:pt-20 lg:px-12">
            {/* Header */}
            <div className="mx-auto max-w-2xl text-center">
                <div
                    className="mb-5 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]"
                    style={{ color: "#8FC5FF", background: "rgba(0,102,255,0.10)", border: "1px solid rgba(0,102,255,0.22)" }}
                >
                    <Sparkles size={13} /> Simple, transparent pricing
                </div>
                <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.04em] sm:text-[46px]">
                    Pick the plan that fits your <span style={{ color: BLUE }}>pipeline.</span>
                </h1>
                <p className="mx-auto mt-4 max-w-xl text-[15px] leading-relaxed" style={{ color: "rgba(235,238,245,0.52)" }}>
                    Start free, upgrade when your team is ready. Every plan includes the core Sales OS workspace, a shared inbox and reporting.
                </p>

                {/* Billing toggle */}
                <div className="mt-8 inline-flex items-center gap-1 rounded-xl p-1" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.09)" }}>
                    <button
                        type="button"
                        onClick={() => setAnnual(false)}
                        aria-pressed={!annual}
                        className="rounded-lg px-4 py-2 text-[13px] font-medium transition-all"
                        style={{
                            background: !annual ? BLUE : "transparent",
                            color: !annual ? "#FFFFFF" : "rgba(235,238,245,0.60)",
                            boxShadow: !annual ? "0 4px 14px rgba(0,102,255,0.30)" : "none",
                        }}
                    >
                        Monthly
                    </button>
                    <button
                        type="button"
                        onClick={() => setAnnual(true)}
                        aria-pressed={annual}
                        className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-[13px] font-medium transition-all"
                        style={{
                            background: annual ? BLUE : "transparent",
                            color: annual ? "#FFFFFF" : "rgba(235,238,245,0.60)",
                            boxShadow: annual ? "0 4px 14px rgba(0,102,255,0.30)" : "none",
                        }}
                    >
                        Annual
                        <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                            style={{
                                color: annual ? "#FFFFFF" : GREEN,
                                background: annual ? "rgba(255,255,255,0.20)" : "rgba(0,196,140,0.12)",
                            }}
                        >
                            Save 20%
                        </span>
                    </button>
                </div>
            </div>

            {/* Trust bar */}
            <div className="mt-10 flex flex-wrap items-center justify-center gap-x-7 gap-y-3 text-center text-[12px]" style={{ color: "rgba(235,238,245,0.45)" }}>
                {[
                    { icon: CreditCard, label: "No credit card to start" },
                    { icon: RefreshCw, label: "Cancel anytime" },
                    { icon: ShieldCheck, label: "Your data stays yours" },
                    { icon: Headphones, label: "Human support, not a bot" },
                ].map(({ icon: Icon, label }) => (
                    <span key={label} className="inline-flex items-center gap-1.5">
                        <Icon size={14} style={{ color: GREEN }} /> {label}
                    </span>
                ))}
            </div>

            {/* Plans */}
            <div className="mt-12 grid grid-cols-1 items-stretch gap-5 md:grid-cols-2 xl:grid-cols-4">
                {PLANS.map((plan) => {
                    const price = annual ? plan.annual : plan.monthly;
                    return (
                        <div
                            key={plan.name}
                            className="relative flex flex-col rounded-2xl p-6 sm:p-7"
                            style={{
                                background: plan.featured ? "rgba(0,102,255,0.07)" : "rgba(255,255,255,0.035)",
                                border: plan.featured ? `1px solid ${BLUE}` : "1px solid rgba(255,255,255,0.09)",
                                boxShadow: plan.featured
                                    ? `0 18px 60px rgba(0,102,255,0.18), inset 0 1px 0 ${BLUE}44`
                                    : "inset 0 1px 0 rgba(255,255,255,0.04)",
                            }}
                        >
                            {plan.featured && (
                                <div
                                    className="absolute -top-3 left-6 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white"
                                    style={{ background: BLUE, boxShadow: "0 6px 18px rgba(0,102,255,0.40)" }}
                                >
                                    <Sparkles size={11} /> Most popular
                                </div>
                            )}
                            <h2 className="text-[18px] font-semibold tracking-[-0.02em]">{plan.name}</h2>
                            <p className="mt-1.5 min-h-[38px] text-[13px] leading-relaxed" style={{ color: "rgba(235,238,245,0.48)" }}>
                                {plan.tagline}
                            </p>

                            <div className="mt-6 flex items-end gap-1.5">
                                <span className="text-[40px] font-semibold leading-none tracking-[-0.05em]">{fmt(price)}</span>
                                <span className="pb-1 text-[13px]" style={{ color: "rgba(235,238,245,0.45)" }}>/ month</span>
                            </div>
                            <p className="mt-2 text-[11px]" style={{ color: "rgba(235,238,245,0.35)" }}>
                                {annual ? `Billed ${fmt(plan.annual * 12)} once per year` : "Billed monthly · + GST"}
                            </p>

                            <Link
                                href="/#login-form"
                                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-[13px] font-semibold text-white transition-all hover:opacity-90 active:scale-[0.99]"
                                style={{
                                    background: plan.featured ? BLUE : "rgba(255,255,255,0.07)",
                                    border: plan.featured ? "none" : "1px solid rgba(255,255,255,0.12)",
                                    boxShadow: plan.featured ? "0 8px 24px rgba(0,102,255,0.28)" : "none",
                                }}
                            >
                                {plan.cta} <ArrowRight size={15} />
                            </Link>

                            <div className="my-6 h-px w-full" style={{ background: "rgba(255,255,255,0.07)" }} />

                            <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "rgba(235,238,245,0.38)" }}>
                                What&apos;s included
                            </div>
                            <ul className="flex flex-col gap-3">
                                {plan.features.map((feature) => (
                                    <li key={feature} className="flex items-start gap-2.5 text-[13px]" style={{ color: "rgba(235,238,245,0.72)" }}>
                                        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full" style={{ background: `${GREEN}1A`, color: GREEN }}>
                                            <Check size={11} />
                                        </span>
                                        {feature}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    );
                })}

                {/* Enterprise contact card */}
                <div
                    className="relative flex flex-col rounded-2xl p-6 sm:p-7"
                    style={{ background: "rgba(255,255,255,0.02)", border: "1px dashed rgba(255,255,255,0.18)" }}
                >
                    <h2 className="text-[18px] font-semibold tracking-[-0.02em]">Custom</h2>
                    <p className="mt-1.5 min-h-[38px] text-[13px] leading-relaxed" style={{ color: "rgba(235,238,245,0.48)" }}>
                        Custom volumes, security reviews and onboarding.
                    </p>
                    <div className="mt-6 flex items-end gap-1.5">
                        <span className="text-[40px] font-semibold leading-none tracking-[-0.05em]">Let&apos;s talk</span>
                    </div>
                    <p className="mt-2 text-[11px]" style={{ color: "rgba(235,238,245,0.35)" }}>Tailored to your team · billed annually</p>
                    <Link
                        href="mailto:sales@scalepods.co"
                        className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-[13px] font-semibold text-white transition-all hover:opacity-90 active:scale-[0.99]"
                        style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)" }}
                    >
                        Contact sales <ArrowRight size={15} />
                    </Link>
                    <div className="my-6 h-px w-full" style={{ background: "rgba(255,255,255,0.07)" }} />
                    <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "rgba(235,238,245,0.38)" }}>
                        Built for your team
                    </div>
                    <ul className="flex flex-col gap-3">
                        {[
                            "Custom seats, sends and voice minutes",
                            "SSO / SAML and audit logging",
                            "Security review and DPA support",
                            "Dedicated onboarding and migration",
                            "Quarterly business reviews",
                            "Invoicing and custom terms",
                        ].map((feature) => (
                            <li key={feature} className="flex items-start gap-2.5 text-[13px]" style={{ color: "rgba(235,238,245,0.72)" }}>
                                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full" style={{ background: `${GREEN}1A`, color: GREEN }}>
                                    <Check size={11} />
                                </span>
                                {feature}
                            </li>
                        ))}
                    </ul>
                </div>
            </div>

            {/* Comparison table */}
            <section className="mt-24">
                <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <h2 className="text-[26px] font-semibold tracking-[-0.035em] sm:text-[32px]">Compare every plan</h2>
                        <p className="mt-2 text-[13px]" style={{ color: "rgba(235,238,245,0.45)" }}>A closer look at what is included in each tier.</p>
                    </div>
                    <span className="text-[11px]" style={{ color: "rgba(235,238,245,0.32)" }}>
                        Prices shown are per month
                    </span>
                </div>
                <div className="overflow-x-auto rounded-2xl" style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)" }}>
                    <table className="w-full min-w-[620px] border-collapse text-left">
                        <thead>
                            <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", background: "rgba(255,255,255,0.02)" }}>
                                <th className="px-5 py-4 text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: "rgba(235,238,245,0.42)" }}>Feature</th>
                                {PLANS.map((plan) => (
                                    <th key={plan.name} className="px-5 py-4 text-[13px] font-semibold" style={{ color: plan.featured ? BLUE : "rgba(255,255,255,0.85)" }}>
                                        {plan.name}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {COMPARISON.map((row, index) => (
                                <tr key={row.label} style={{ borderBottom: index === COMPARISON.length - 1 ? "none" : "1px solid rgba(255,255,255,0.055)" }}>
                                    <td className="px-5 py-3.5 text-[13px]" style={{ color: "rgba(235,238,245,0.62)" }}>{row.label}</td>
                                    {row.values.map((value, i) => (
                                        <td key={i} className="px-5 py-3.5"><CellValue value={value} /></td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>

            {/* FAQ */}
            <section className="mt-24">
                <div className="mb-6">
                    <h2 className="text-[26px] font-semibold tracking-[-0.035em] sm:text-[32px]">Questions, answered</h2>
                    <p className="mt-2 text-[13px]" style={{ color: "rgba(235,238,245,0.45)" }}>Everything you need to know before you get started.</p>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {FAQS.map((faq) => (
                        <details
                            key={faq.q}
                            className="group rounded-xl px-5 py-4"
                            style={{ background: "rgba(255,255,255,0.035)", border: "1px solid rgba(255,255,255,0.08)" }}
                        >
                            <summary
                                className="flex cursor-pointer list-none items-center justify-between gap-4 text-[14px] font-medium [&::-webkit-details-marker]:hidden"
                                style={{ color: "rgba(255,255,255,0.88)" }}
                            >
                                {faq.q}
                                <ChevronDown size={16} className="shrink-0 transition-transform group-open:rotate-180" style={{ color: BLUE }} />
                            </summary>
                            <p className="mt-3 text-[13px] leading-relaxed" style={{ color: "rgba(235,238,245,0.52)" }}>{faq.a}</p>
                        </details>
                    ))}
                </div>
            </section>

            {/* Closing CTA */}
            <div
                className="mt-20 flex flex-col items-center justify-between gap-5 rounded-2xl px-6 py-8 text-center sm:flex-row sm:text-left"
                style={{ background: `linear-gradient(100deg, rgba(0,102,255,0.14), rgba(0,196,140,0.06))`, border: "1px solid rgba(0,102,255,0.24)" }}
            >
                <div>
                    <h3 className="text-[20px] font-semibold tracking-[-0.03em]">Ready to keep your pipeline moving?</h3>
                    <p className="mt-1 text-[13px]" style={{ color: "rgba(235,238,245,0.52)" }}>Your first sequence is a few minutes away. No setup fees, no long contracts.</p>
                </div>
                <Link
                    href="/#login-form"
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl px-5 py-3 text-[13px] font-semibold text-white transition-all hover:opacity-90 active:scale-[0.98]"
                    style={{ background: BLUE, boxShadow: "0 8px 24px rgba(0,102,255,0.30)" }}
                >
                    Start for free <ArrowRight size={15} />
                </Link>
            </div>
        </div>
        </PublicShell>
    );
}
