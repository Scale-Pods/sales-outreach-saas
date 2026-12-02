"use client";

import { useEffect, useState } from "react";
import { SiRazorpay } from "react-icons/si";
import { FaPhoneAlt } from "react-icons/fa";
import { ArrowUpRight, Building2, CalendarDays, Check, CreditCard, Crown, Download, FileText, Rocket, ShieldCheck, Sparkles, Users, Zap } from "lucide-react";
import { Badge, Button, Callout, Card, Modal, Page, PageHeader, Tabs, cx, toast, fmtDate } from "@/components/saas/ui";
import { PLANS, getPlan, inr, planPrice } from "@/lib/saas/plans";
import type { Cycle, Plan, PlanId } from "@/lib/saas/plans";
import { useSubscription } from "@/lib/saas/subscription";

declare global {
    interface Window {
        Razorpay?: any;
    }
}

const PLAN_ICON: Record<PlanId, any> = { basic: Zap, growth: Rocket, enterprise: Crown };
const PLAN_COLOR: Record<PlanId, string> = { basic: "#60A5FA", growth: "#A78BFA", enterprise: "#F59E0B" };
const RANK: Record<PlanId, number> = { basic: 0, growth: 1, enterprise: 2 };

function loadRazorpay(): Promise<boolean> {
    return new Promise((resolve) => {
        if (window.Razorpay) return resolve(true);
        const s = document.createElement("script");
        s.src = "https://checkout.razorpay.com/v1/checkout.js";
        s.onload = () => resolve(true);
        s.onerror = () => resolve(false);
        document.body.appendChild(s);
    });
}

export default function BillingPage() {
    const { sub, patch, trialDaysLeft } = useSubscription();
    const [real, setReal] = useState({ minutes: 0, calls: 0, agents: 0, numbers: 0 });
    useEffect(() => {
        const j = (u: string) => fetch(u, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        Promise.all([j("/api/voice/stats?days=30"), j("/api/voice/setup-status")]).then(([st, su]) =>
            setReal({ minutes: st?.totals?.talkMinutes ?? 0, calls: st?.totals?.calls ?? 0, agents: su?.deployed ?? 0, numbers: su?.numbers ?? 0 }),
        );
    }, []);
    const [cycle, setCycle] = useState<Cycle>("monthly");
    const [configured, setConfigured] = useState<boolean | null>(null);
    const [paying, setPaying] = useState<PlanId | null>(null);
    const [confirm, setConfirm] = useState<Plan | null>(null);

    useEffect(() => {
        fetch("/api/billing/razorpay/order")
            .then((r) => r.json())
            .then((d) => setConfigured(!!d.configured))
            .catch(() => setConfigured(false));
    }, []);
    useEffect(() => setCycle(sub.cycle), [sub.cycle]);

    const current = getPlan(sub.planId);

    const checkout = async (plan: Plan) => {
        setPaying(plan.id);
        try {
            const res = await fetch("/api/billing/razorpay/order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ planId: plan.id, cycle }) });
            const order = await res.json();
            if (!res.ok) {
                toast(order.configured === false ? "Razorpay keys not set" : "Checkout failed", { description: order.error, tone: "error" });
                return;
            }
            if (!(await loadRazorpay())) {
                toast("Could not load Razorpay checkout", { tone: "error" });
                return;
            }
            const rzp = new window.Razorpay({
                key: order.keyId,
                order_id: order.orderId,
                amount: order.amount,
                currency: order.currency,
                name: "ScalePods Sales OS",
                description: `${plan.name} plan · ${cycle === "monthly" ? "Monthly" : "Yearly"}`,
                prefill: { email: order.email ?? "" },
                theme: { color: "#6366F1" },
                handler: async (resp: any) => {
                    const v = await fetch("/api/billing/razorpay/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(resp) }).then((r) => r.json());
                    if (!v.ok) {
                        toast("Payment could not be verified", { description: v.error, tone: "error" });
                        return;
                    }
                    const planId = (v.plan as PlanId) ?? plan.id;
                    const c = (v.cycle as Cycle) ?? cycle;
                    const renews = new Date();
                    renews.setMonth(renews.getMonth() + (c === "monthly" ? 1 : 12));
                    patch((prev) => ({
                        planId,
                        cycle: c,
                        status: "active",
                        renewsAt: renews.toISOString(),
                        invoices: [{ id: `INV-${Date.now().toString().slice(-8)}`, date: new Date().toISOString(), planId, cycle: c, amount: (v.amount ?? order.amount) / 100, paymentId: v.paymentId, status: "paid" }, ...prev.invoices],
                    }));
                    toast(`You're on ${getPlan(planId).name}`, { description: "Payment successful — thank you!" });
                },
                modal: { ondismiss: () => setPaying(null) },
            });
            rzp.on("payment.failed", (e: any) => toast("Payment failed", { description: e?.error?.description, tone: "error" }));
            rzp.open();
        } finally {
            setPaying(null);
            setConfirm(null);
        }
    };

    // real usage from this workspace (Supabase call log + the tenant's Vapi account)
    const usage = [
        { label: "Voice minutes (last 30 days)", used: real.minutes, limit: current.limits.voiceMinutes, icon: FaPhoneAlt, color: "#A78BFA" },
        { label: "AI agents deployed", used: real.agents, limit: current.limits.agents, icon: Sparkles, color: "#F59E0B" },
        { label: "Phone numbers", used: real.numbers, limit: current.limits.numbers, icon: Zap, color: "#60A5FA" },
        { label: "Calls placed (last 30 days)", used: real.calls, limit: Math.max(real.calls, 1), icon: Users, color: "#34D399", noLimit: true },
    ];

    return (
        <Page>
            <PageHeader
                icon={CreditCard}
                accent="#A78BFA"
                eyebrow="Workspace · Billing"
                title="Plans & billing"
                description="Upgrade your plan, track usage against your limits and download invoices. Payments are processed securely by Razorpay."
                actions={
                    <Button variant="secondary" size="sm" href="/dashboard/support#new-ticket" iconRight={ArrowUpRight}>
                        Billing help
                    </Button>
                }
            />

            {/* Current plan */}
            <div className="glass relative overflow-hidden rounded-2xl p-6">
                <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full" style={{ background: PLAN_COLOR[current.id], opacity: 0.18, filter: "blur(60px)" }} />
                <div className="relative grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                    <div className="flex items-start gap-4">
                        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl" style={{ background: `${PLAN_COLOR[current.id]}1F`, color: PLAN_COLOR[current.id], border: `1px solid ${PLAN_COLOR[current.id]}40` }}>
                            {(() => {
                                const I = PLAN_ICON[current.id];
                                return <I size={24} />;
                            })()}
                        </span>
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <p className="text-[22px] font-semibold tracking-[-0.03em] text-white">{current.name} plan</p>
                                {sub.status === "trial" ? <Badge tone="amber" dot>Free trial · {trialDaysLeft} days left</Badge> : <Badge tone="green" dot>Active</Badge>}
                            </div>
                            <p className="mt-1 text-[13px]" style={{ color: "var(--text-2)" }}>{current.tagline}</p>
                            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px]" style={{ color: "var(--text-3)" }}>
                                <span className="inline-flex items-center gap-1.5">
                                    <CalendarDays size={13} />
                                    {sub.status === "trial" ? `Trial ends ${fmtDate(sub.trialEndsAt)}` : `Renews ${fmtDate(sub.renewsAt)}`}
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <Users size={13} /> {current.limits.seats} seats
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                    <ShieldCheck size={13} /> Billed {sub.cycle}
                                </span>
                            </div>
                        </div>
                    </div>
                    <div className="flex flex-col items-start gap-1 lg:items-end">
                        <p className="text-[28px] font-semibold tabular-nums tracking-[-0.03em] text-white">
                            {inr(sub.cycle === "monthly" ? current.monthly : current.yearlyMonthly)}
                            <span className="text-[13px] font-medium" style={{ color: "var(--text-3)" }}> / month</span>
                        </p>
                        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>+ GST as applicable</p>
                    </div>
                </div>
            </div>

            {/* Usage */}
            <section className="space-y-3">
                <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-white">Usage this billing period</h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {usage.map((u) => {
                        const pct = Math.min(100, Math.round((u.used / u.limit) * 100));
                        return (
                            <div key={u.label} className="glass rounded-2xl p-4">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-[12px] font-medium" style={{ color: "var(--text-3)" }}>{u.label}</span>
                                    <u.icon size={14} style={{ color: u.color }} />
                                </div>
                                <p className="mt-2 text-[22px] font-semibold tabular-nums tracking-[-0.03em] text-white">
                                    {u.used.toLocaleString("en-US")}
                                    {!u.noLimit && <span className="text-[12.5px] font-medium" style={{ color: "var(--text-3)" }}> / {u.limit.toLocaleString("en-US")}</span>}
                                </p>
                                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                                    <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: pct > 85 ? "#F87171" : u.color }} />
                                </div>
                                <p className="mt-2 text-[11.5px]" style={{ color: pct > 85 ? "#FCA5A5" : "var(--text-3)" }}>{pct}% used</p>
                            </div>
                        );
                    })}
                </div>
            </section>

            {/* Plans */}
            <section className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-white">Change plan</h2>
                        <p className="mt-0.5 text-[12.5px]" style={{ color: "var(--text-3)" }}>Upgrades take effect immediately. Prices in INR.</p>
                    </div>
                    <Tabs
                        value={cycle}
                        onChange={setCycle}
                        tabs={[
                            { value: "monthly", label: "Monthly" },
                            { value: "yearly", label: "Yearly", badge: <span className="rounded-full bg-emerald-500/20 px-1.5 text-[10px] font-bold text-emerald-300">−20%</span> },
                        ]}
                    />
                </div>

                {configured === false && (
                    <Callout tone="amber" title="Razorpay is not connected yet">
                        Add <code className="text-[#FCD34D]">RAZORPAY_KEY_ID</code> and <code className="text-[#FCD34D]">RAZORPAY_KEY_SECRET</code> to <code className="text-[#FCD34D]">.env.local</code> (test keys work) and restart the server to enable checkout.
                    </Callout>
                )}

                <div className="grid gap-4 lg:grid-cols-3">
                    {PLANS.map((p) => {
                        const Icon = PLAN_ICON[p.id];
                        const color = PLAN_COLOR[p.id];
                        const isCurrent = p.id === sub.planId && sub.status === "active" && cycle === sub.cycle;
                        const per = cycle === "monthly" ? p.monthly : p.yearlyMonthly;
                        const label = isCurrent ? "Current plan" : sub.status === "trial" ? `Choose ${p.name}` : RANK[p.id] > RANK[sub.planId] ? `Upgrade to ${p.name}` : `Switch to ${p.name}`;
                        return (
                            <div
                                key={p.id}
                                className={cx("glass relative flex flex-col rounded-2xl p-6")}
                                style={p.featured ? { borderColor: `${color}80`, boxShadow: `0 0 0 1px ${color}40, 0 30px 60px -30px ${color}` } : undefined}
                            >
                                {p.featured && (
                                    <span className="absolute -top-3 left-6 rounded-full px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-white" style={{ background: "linear-gradient(135deg,#8B5CF6,#6366F1)" }}>
                                        Most popular
                                    </span>
                                )}
                                <div className="flex items-center gap-3">
                                    <span className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ background: `${color}1A`, color, border: `1px solid ${color}38` }}>
                                        <Icon size={18} />
                                    </span>
                                    <div>
                                        <p className="text-[16px] font-semibold text-white">{p.name}</p>
                                        <p className="text-[12px]" style={{ color: "var(--text-3)" }}>{p.tagline}</p>
                                    </div>
                                </div>
                                <div className="mt-5 flex items-baseline gap-1.5">
                                    <span className="text-[34px] font-semibold tabular-nums tracking-[-0.04em] text-white">{inr(per)}</span>
                                    <span className="text-[13px]" style={{ color: "var(--text-3)" }}>/ month</span>
                                </div>
                                <p className="mt-1 h-4 text-[12px]" style={{ color: "var(--text-3)" }}>{cycle === "yearly" ? `${inr(per * 12)} billed yearly` : `≈ $${p.usd.monthly} USD`}</p>
                                <Button
                                    className="mt-5 w-full"
                                    variant={isCurrent ? "secondary" : p.featured ? "primary" : "secondary"}
                                    disabled={isCurrent}
                                    loading={paying === p.id}
                                    icon={isCurrent ? Check : undefined}
                                    onClick={() => setConfirm(p)}
                                >
                                    {label}
                                </Button>
                                <div className="my-5 h-px" style={{ background: "var(--line)" }} />
                                <ul className="space-y-2.5">
                                    {p.features.map((f) => (
                                        <li key={f} className="flex items-start gap-2.5 text-[12.5px]" style={{ color: "var(--text-2)" }}>
                                            <Check size={14} className="mt-0.5 shrink-0" style={{ color }} />
                                            {f}
                                        </li>
                                    ))}
                                </ul>
                                <div className="mt-5 grid grid-cols-2 gap-2 border-t pt-4 text-[11.5px]" style={{ borderColor: "var(--line)", color: "var(--text-3)" }}>
                                    <span>{p.limits.emails.toLocaleString("en-US")} emails</span>
                                    <span>{p.limits.whatsapp.toLocaleString("en-US")} WhatsApp</span>
                                    <span>{p.limits.voiceMinutes.toLocaleString("en-US")} voice min</span>
                                    <span>{p.limits.aiReplies.toLocaleString("en-US")} AI replies</span>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </section>

            {/* Invoices */}
            <Card title="Invoices" description="Every successful Razorpay payment appears here." icon={FileText} accent="#34D399">
                {sub.invoices.length === 0 ? (
                    <p className="py-6 text-center text-[13px]" style={{ color: "var(--text-3)" }}>No invoices yet — you&apos;re on the free trial.</p>
                ) : (
                    <div className="glass-inset overflow-x-auto rounded-xl">
                        <table className="w-full min-w-[600px] text-left">
                            <thead>
                                <tr className="text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: "var(--text-3)" }}>
                                    <th className="px-4 py-3 font-semibold">Invoice</th>
                                    <th className="px-4 py-3 font-semibold">Date</th>
                                    <th className="px-4 py-3 font-semibold">Plan</th>
                                    <th className="px-4 py-3 font-semibold">Amount</th>
                                    <th className="px-4 py-3 font-semibold">Status</th>
                                    <th className="px-4 py-3 text-right font-semibold">PDF</th>
                                </tr>
                            </thead>
                            <tbody>
                                {sub.invoices.map((inv) => (
                                    <tr key={inv.id} className="border-t text-[12.5px]" style={{ borderColor: "var(--line)" }}>
                                        <td className="px-4 py-3 font-mono font-semibold text-white">{inv.id}</td>
                                        <td className="px-4 py-3" style={{ color: "var(--text-2)" }}>{fmtDate(inv.date)}</td>
                                        <td className="px-4 py-3" style={{ color: "var(--text-2)" }}>
                                            {getPlan(inv.planId).name} · {inv.cycle}
                                        </td>
                                        <td className="px-4 py-3 tabular-nums text-white">{inr(inv.amount)}</td>
                                        <td className="px-4 py-3">
                                            <Badge tone="green" dot>Paid</Badge>
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                            <Button variant="ghost" size="sm" icon={Download} onClick={() => toast("Invoice PDFs are emailed by Razorpay", { description: inv.paymentId, tone: "info" })}>
                                                PDF
                                            </Button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            <div className="flex flex-wrap items-center justify-between gap-3 text-[12px]" style={{ color: "var(--text-3)" }}>
                <span className="inline-flex items-center gap-2">
                    <SiRazorpay size={14} style={{ color: "#3395FF" }} /> Payments secured by Razorpay · UPI, cards, netbanking & wallets
                </span>
                <span className="inline-flex items-center gap-2">
                    <Building2 size={13} /> Need custom volume? <a href="/dashboard/support#new-ticket" className="font-semibold text-[#A5B4FC]">Talk to sales</a>
                </span>
            </div>

            <Modal
                open={!!confirm}
                onClose={() => setConfirm(null)}
                width={460}
                title={confirm ? `Upgrade to ${confirm.name}` : ""}
                description="You'll be taken to Razorpay's secure checkout."
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setConfirm(null)}>
                            Cancel
                        </Button>
                        <Button variant="primary" icon={SiRazorpay as any} loading={!!paying} disabled={configured === false} onClick={() => confirm && checkout(confirm)}>
                            Pay with Razorpay
                        </Button>
                    </>
                }
            >
                {confirm && (
                    <div className="space-y-2.5">
                        {[
                            { k: "Plan", v: confirm.name },
                            { k: "Billing cycle", v: cycle === "monthly" ? "Monthly" : "Yearly (20% off)" },
                            { k: "Amount due today", v: inr(planPrice(confirm, cycle)) },
                        ].map((r) => (
                            <div key={r.k} className="glass-inset flex items-center justify-between rounded-xl px-4 py-3 text-[13px]">
                                <span style={{ color: "var(--text-3)" }}>{r.k}</span>
                                <span className="font-semibold text-white">{r.v}</span>
                            </div>
                        ))}
                        <p className="pt-1 text-[11.5px]" style={{ color: "var(--text-3)" }}>GST is added at checkout where applicable.</p>
                    </div>
                )}
            </Modal>
        </Page>
    );
}
