"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Circle, LayoutDashboard, ListChecks, Loader2, Rocket, Wand2 } from "lucide-react";
import { Button, Page, PageHeader } from "@/components/saas/ui";
import { VoiceStats } from "@/components/voice-campaigns/voice-stats";

type Status = {
    vapi: { connected: boolean };
    flags: { billingConfirmed?: boolean };
    aiKey: string | null;
    vapiBillingIssue: { error: string; updated_at: string } | null;
    twilio: { connected: boolean; upgraded?: boolean | null; balance?: number | null; currency?: string | null };
    numbers: number;
    agents: number;
    deployed: number;
    campaigns: number;
};

/** Home: the workspace's voice setup (from Supabase / Vapi / Twilio) and live call numbers. */
export default function DashboardPage() {
    const [st, setSt] = useState<Status | null>(null);
    const [name, setName] = useState("");

    useEffect(() => {
        const load = () =>
            fetch("/api/voice/setup-status", { cache: "no-store" })
                .then((r) => (r.ok ? r.json() : null))
                .then((d) => d && setSt(d))
                .catch(() => {});
        load();
        const t = setInterval(load, 30000);
        fetch("/api/onboarding", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => d?.name && setName(String(d.name).split(" ")[0]))
            .catch(() => {});
        return () => clearInterval(t);
    }, []);

    const items = st
        ? [
              { label: "Connect Vapi", ok: st.vapi.connected, href: "/dashboard/voice/setup#setup" },
              {
                  label: "Card + auto-recharge on Vapi ($5 → $10)",
                  // Vapi does not expose billing to API keys — this is the user's confirmation (setup guide / Agent studio)
                  ok: !!st.flags?.billingConfirmed,
                  href: "/dashboard/voice/setup#setup",
              },
              { label: "Connect Twilio", ok: st.twilio.connected, href: "/dashboard/voice/setup#setup" },
              { label: "Upgrade Twilio (card added)", ok: st.twilio.connected ? st.twilio.upgraded ?? null : false, href: "https://console.twilio.com/us1/billing/manage-billing/upgrade", external: true },
              { label: "Phone number in Vapi", ok: st.numbers > 0, href: "/dashboard/voice/setup#setup" },
              { label: "AI key for call analysis", ok: !!st.aiKey, href: "/dashboard/voice/setup#setup" },
              { label: "Agent built and deployed", ok: st.deployed > 0, href: st.agents ? "/dashboard/voice/setup#agents" : "/dashboard/voice/setup#templates" },
              { label: "First campaign", ok: st.campaigns > 0, href: "/dashboard/voice/campaigns" },
          ]
        : [];
    const doneCount = items.filter((i) => i.ok === true).length;
    const allDone = items.length > 0 && items.every((i) => i.ok !== false);

    return (
        <Page>
            <PageHeader
                icon={LayoutDashboard}
                accent="#A78BFA"
                eyebrow="Dashboard"
                title={name ? `Welcome back, ${name}` : "Dashboard"}
                description="Your AI voice agents at a glance: setup, calls, connections and positive outcomes."
                actions={
                    <>
                        <Button variant="secondary" icon={Wand2} href="/dashboard/voice/setup#agents">
                            Agent studio
                        </Button>
                        <Button variant="secondary" icon={ListChecks} href="/dashboard/voice/logs">
                            Call logs
                        </Button>
                        <Button variant="primary" icon={Rocket} href="/dashboard/voice/campaigns">
                            Campaigns
                        </Button>
                    </>
                }
            />

            {st?.vapiBillingIssue && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4" style={{ background: "rgba(239,68,68,0.10)", border: "1px solid rgba(239,68,68,0.45)" }}>
                    <div>
                        <p className="text-[14px] font-semibold text-[#FCA5A5]">Vapi stopped a call for a billing reason</p>
                        <p className="mt-0.5 text-[12.5px] text-white/70">“{st.vapiBillingIssue.error.slice(0, 160)}”. Add credits or a card in Vapi and turn on auto-recharge ($5 → $10), otherwise campaign calls keep failing.</p>
                    </div>
                    <a href="https://dashboard.vapi.ai/org/billing" target="_blank" rel="noreferrer" className="sp-btn sp-btn-primary sp-btn-sm">
                        Open Vapi billing
                    </a>
                </div>
            )}
            {!st ? (
                <div className="glass flex items-center gap-2 rounded-2xl p-5 text-[13px] text-white/60">
                    <Loader2 size={15} className="animate-spin" /> Checking your setup…
                </div>
            ) : (
                !allDone && (
                    <div className="glass rounded-2xl p-5">
                        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                            <div>
                                <p className="sp-eyebrow mb-1" style={{ color: "#A78BFA" }}>
                                    Setup
                                </p>
                                <p className="text-[17px] font-semibold tracking-[-0.02em] text-white">Finish setting up your AI caller</p>
                            </div>
                            <p className="text-[13px] text-white/60">
                                <b className="text-[20px] text-white">{doneCount}</b> / {items.length} done
                            </p>
                        </div>
                        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                            <div className="h-full rounded-full transition-all" style={{ width: `${(doneCount / items.length) * 100}%`, background: "linear-gradient(90deg,#8B5CF6,#3B82F6,#14B8A6)" }} />
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                            {items.map((i) => {
                                const body = (
                                    <>
                                        {i.ok === true ? <CheckCircle2 size={16} className="shrink-0 text-[#34D399]" /> : <Circle size={16} className="shrink-0 text-white/30" />}
                                        <span className={i.ok === true ? "flex-1 text-white/55 line-through" : "flex-1 font-medium text-white"}>{i.label}</span>
                                        {i.ok !== true && <ArrowRight size={14} className="shrink-0 text-white/40" />}
                                    </>
                                );
                                const cls = "glass-inset flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px] transition-colors hover:bg-white/[0.05]";
                                return i.external ? (
                                    <a key={i.label} href={i.href} target="_blank" rel="noreferrer" className={cls}>
                                        {body}
                                    </a>
                                ) : (
                                    <Link key={i.label} href={i.href} className={cls}>
                                        {body}
                                    </Link>
                                );
                            })}
                        </div>
                        {st.twilio.balance !== null && st.twilio.balance !== undefined && (
                            <p className="mt-3 text-[12px] text-white/45">
                                Twilio balance: <b className="text-white/80">{st.twilio.currency === "USD" || !st.twilio.currency ? "$" : `${st.twilio.currency} `}{st.twilio.balance.toFixed(2)}</b>
                            </p>
                        )}
                    </div>
                )
            )}

            <VoiceStats />
        </Page>
    );
}
