"use client";

import { useState } from "react";
import { FaEnvelope, FaPhoneAlt, FaWhatsapp } from "react-icons/fa";
import { Tabs } from "@/components/saas/ui";
import { PLAN_LIMITS, TIERS, fmtLimit, type Tier } from "@/lib/platform/plan-limits";
import { EMAIL_PLAN_LIMITS } from "@/lib/platform/email-plan-limits";
import { PLANS } from "@/lib/saas/plans";

type Channel = "voice" | "email" | "whatsapp";
type Row = [label: string, value: (t: Tier) => string];

const yes = (v: boolean) => (v ? "Yes" : "—");
const voice = (label: string, value: (l: (typeof PLAN_LIMITS)[Tier]) => string): Row => [label, (t) => value(PLAN_LIMITS[t])];
const email = (label: string, value: (l: (typeof EMAIL_PLAN_LIMITS)[Tier]) => string): Row => [label, (t) => value(EMAIL_PLAN_LIMITS[t])];
const whatsappAllowance = (t: Tier) => PLANS.find((p) => p.id === t)?.limits.whatsapp;

const ROWS: Record<Channel, Row[]> = {
    voice: [
        voice("Campaigns", (l) => (l.period === "total" ? `${l.campaigns} in total` : l.campaigns < 0 ? "Unlimited" : `${l.campaigns} at a time`)),
        voice("New leads", (l) => `${fmtLimit(l.leads)}${l.period === "total" ? " in total" : " / month"}`),
        voice("AI calls", (l) => `${fmtLimit(l.calls)}${l.period === "total" ? " in total" : " / month"}`),
        voice("Calls per lead", (l) => String(l.callsPerLead)),
        voice("Follow-up window", (l) => (l.followUpDays <= 1 ? "Same day" : `${l.followUpDays} days`)),
        voice("Calls at the same time", (l) => String(l.linesAtOnce)),
        voice("Voice agents", (l) => fmtLimit(l.agents)),
        voice("Ready-made agent templates", (l) => (l.templates < 0 ? "All" : String(l.templates))),
        voice("Build agents from scratch, with step-by-step help", () => "Yes"),
        voice("Phone numbers", (l) => fmtLimit(l.numbers)),
        voice("Users", (l) => fmtLimit(l.users)),
        voice("Ask AI prompt writing", (l) => (l.aiRewrites ? `${fmtLimit(l.aiRewrites)} / month` : "—")),
        voice("Ask AI call analysis setup", (l) => (l.customAnalysis ? "Yes" : "—")),
        voice("Knowledge base sources", (l) => fmtLimit(l.knowledgeSources)),
        voice("Model & call behaviour settings", (l) => yes(l.advancedSettings)),
        voice("Your own call analysis & hot-lead alerts", (l) => yes(l.customAnalysis)),
        voice("Import agents & webhooks", (l) => yes(l.integrations)),
    ],
    email: [
        email("Connected mailboxes", (l) => fmtLimit(l.inboxes)),
        email("Emails", (l) => `${fmtLimit(l.monthlyEmails)} / month`),
        email("Active leads", (l) => fmtLimit(l.activeLeads)),
        email("AI credits", (l) => `${fmtLimit(l.aiCredits)} / month`),
        email("AI inbox sorting", () => "Yes"),
        email("AI reply copilot", (l) => yes(l.replyCopilot)),
        email("Sales CRM", (l) => yes(l.crm)),
        email("Webhooks & API", (l) => yes(l.webhooks)),
        email("Priority support", (l) => yes(l.prioritySupport)),
    ],
    whatsapp: [["Messages", (t) => (whatsappAllowance(t) ? `${fmtLimit(whatsappAllowance(t)!)} / month` : "—")]],
};

/** What each plan includes, one tab per channel. Numbers come from the same tables the app enforces. */
export function ChannelPlans() {
    const [channel, setChannel] = useState<Channel>("voice");
    return (
        <div className="space-y-4">
            <Tabs<Channel>
                value={channel}
                onChange={setChannel}
                tabs={[
                    { value: "voice", label: "AI voice", icon: FaPhoneAlt },
                    { value: "email", label: "Email", icon: FaEnvelope },
                    { value: "whatsapp", label: "WhatsApp", icon: FaWhatsapp, badge: <span className="rounded bg-tint/[0.08] px-1.5 py-0.5 text-[10.5px] text-fg-3">Soon</span> },
                ]}
            />
            {channel === "whatsapp" && <p className="text-[13px] text-fg-3">WhatsApp is coming soon. These are the planned allowances and may change before launch.</p>}
            <div className="overflow-x-auto rounded-2xl border border-tint/[0.08]">
                <table className="w-full min-w-[640px] table-fixed text-left text-[13px]">
                    <thead>
                        <tr className="text-fg">
                            <th className="w-[32%] px-4 py-3 font-semibold">What you get</th>
                            {TIERS.map((t) => (
                                <th key={t} className="px-4 py-3 font-semibold">{PLAN_LIMITS[t].name}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {ROWS[channel].map(([label, value]) => (
                            <tr key={label} className="border-t border-tint/[0.07]">
                                <td className="px-4 py-2.5 text-fg-2">{label}</td>
                                {TIERS.map((t) => (
                                    <td key={t} className="px-4 py-2.5 text-fg-2">{value(t)}</td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
