"use client";

import { useState } from "react";
import { Rocket } from "lucide-react";
import { Badge, Button, Card, Field, Input, Select, fmtDate, toast } from "@/components/saas/ui";
import { PLAN_LIMITS, TIERS, fmtLimit, type Tier } from "@/lib/platform/plan-limits";
import type { PlanSummary } from "@/lib/platform/plan-summary";
import { ACCENT, api, useAdminData } from "./kit";

const SOURCE: Record<PlanSummary["source"], string> = {
    developer: "Set by a developer",
    "developer-account": "Developer account",
    subscription: "Paid subscription",
    free: "No subscription",
};
const LENGTHS = [
    { value: "14", label: "14 days" },
    { value: "30", label: "30 days" },
    { value: "90", label: "3 months" },
    { value: "365", label: "1 year" },
    { value: "", label: "No end date" },
];

/** Developer portal: see a workspace's plan and usage, and move it to any plan. */
export function PlanCard({ workspaceId, onChanged }: { workspaceId: string; onChanged?: () => void }) {
    const { data, error, reload } = useAdminData<{ plan: PlanSummary }>(`/api/admin/workspaces/${workspaceId}/plan`);
    const [tier, setTier] = useState<Tier | "">("");
    const [days, setDays] = useState("30");
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState<"set" | "clear" | null>(null);
    const p = data?.plan;

    const save = async (next: Tier | null) => {
        setBusy(next ? "set" : "clear");
        try {
            await api(`/api/admin/workspaces/${workspaceId}/plan`, { method: "PUT", body: JSON.stringify({ tier: next, days: days ? Number(days) : null, note }) });
            toast(next ? `Moved to ${PLAN_LIMITS[next].name}` : "Back to their own billing");
            setTier("");
            setNote("");
            reload();
            onChanged?.();
        } catch (e) {
            toast("Could not change the plan", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };

    const rows: [string, number, number][] = p
        ? [
              [p.limits.period === "total" ? "Campaigns" : "Campaigns running", p.usage.campaigns, p.limits.campaigns],
              ["Leads", p.usage.leads, p.limits.leads],
              ["Outgoing calls", p.usage.calls, p.limits.calls],
              ["Incoming calls", p.usage.inboundCalls, p.limits.inboundCalls],
              ["Voice agents", p.usage.agents, p.limits.agents],
              ["Knowledge sources", p.usage.knowledge, p.limits.knowledgeSources],
              ["Ask AI this month", p.usage.aiRewrites, p.limits.aiRewrites],
          ]
        : [];

    return (
        <Card info="The plan in force, where it comes from, and how much of each limit is used. A plan set here charges nothing." title="Plan" description="Move this workspace to any plan. It applies at once, to voice and email, and is written to the audit log." icon={Rocket} accent={ACCENT}>
            {error ? (
                <p className="text-[13px] text-danger">{error}</p>
            ) : !p ? (
                <p className="text-[13px] text-fg-3">Loading…</p>
            ) : (
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="violet">{p.limits.name}</Badge>
                        <Badge tone="slate">{SOURCE[p.source]}</Badge>
                        {p.source === "developer" && p.until && <span className="text-[12px] text-fg-3">{new Date(p.until).getFullYear() > new Date().getFullYear() + 20 ? "no end date" : `until ${fmtDate(p.until)}`}</span>}
                        {p.note && <span className="text-[12px] text-fg-3">· {p.note}</span>}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {rows.map(([label, used, max]) => (
                            <div key={label} className="glass-inset rounded-lg px-3 py-2">
                                <p className="text-[11.5px] text-fg-3">{label}</p>
                                <p className="mt-0.5 text-[13px] font-semibold tabular-nums text-fg">
                                    {used.toLocaleString("en-IN")} <span className="font-normal text-fg-3">/ {fmtLimit(max)}</span>
                                </p>
                            </div>
                        ))}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                        <Field label="Move to plan">
                            <Select value={tier} onChange={(e) => setTier(e.target.value as Tier | "")} options={[{ value: "", label: "Choose a plan" }, ...TIERS.map((t) => ({ value: t, label: PLAN_LIMITS[t].name }))]} />
                        </Field>
                        <Field label="For how long">
                            <Select value={days} onChange={(e) => setDays(e.target.value)} options={LENGTHS} />
                        </Field>
                    </div>
                    <Field label="Note (optional)">
                        <Input value={note} maxLength={300} placeholder="e.g. Pilot customer, agreed on call" onChange={(e) => setNote(e.target.value)} />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="primary" icon={Rocket} disabled={!tier} loading={busy === "set"} title="Gives them this plan now, for the length chosen. No money is taken." onClick={() => tier && save(tier)}>
                            Apply plan
                        </Button>
                        {p.source === "developer" && (
                            <Button variant="ghost" loading={busy === "clear"} title="Ends the plan set here. Their subscription, or Free, applies again." onClick={() => save(null)}>
                                Remove and use their own billing
                            </Button>
                        )}
                    </div>
                </div>
            )}
        </Card>
    );
}
