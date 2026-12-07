"use client";

import { useEffect, useState } from "react";
import { Activity, Brain, ChevronDown, ChevronUp, PhoneOutgoing, RefreshCw } from "lucide-react";
import { Badge, Button, Card, EmptyState, Select, fmtDate } from "@/components/saas/ui";

type Run = { id: number; workflow: string; event: string; status: "ok" | "warning" | "error"; call_id: string | null; summary: string | null; details: Record<string, any>; created_at: string };

const EVENT_LABEL: Record<string, string> = {
    call_placed: "Call placed",
    dial_failed: "Dial failed",
    analysed: "Call analysed",
    skipped: "No conversation (not sent to AI)",
    error: "Analysis failed",
    alert_sent: "Alert sent",
};

/**
 * What the automations did, straight from Supabase (voice_workflow_runs): every call the scheduler placed
 * or failed to place, and every analysis with the preset, lead stages, prompt and AI model it used —
 * so you can see the workflows follow your own settings.
 */
export function AutomationRuns() {
    const [runs, setRuns] = useState<Run[] | null>(null);
    const [configured, setConfigured] = useState(true);
    const [wf, setWf] = useState("");
    const [open, setOpen] = useState<number | null>(null);
    const [loading, setLoading] = useState(false);
    const load = () => {
        setLoading(true);
        fetch(`/api/voice/runs${wf ? `?workflow=${wf}` : ""}`, { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => (setRuns(d.runs ?? []), setConfigured(d.configured !== false)))
            .catch(() => setRuns([]))
            .finally(() => setLoading(false));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(load, [wf]);
    useEffect(() => {
        const t = setInterval(load, 20000);
        return () => clearInterval(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wf]);

    return (
        <Card
            title="Automation runs"
            description="Every run of the calling scheduler and the AI call analysis, stored in your workspace. Open a row to see exactly which settings and AI model were used."
            icon={Activity}
            accent="#2DD4BF"
            actions={
                <div className="flex items-center gap-2">
                    <Select className="w-[190px]" value={wf} onChange={(e) => setWf(e.target.value)} options={[{ value: "", label: "All automations" }, { value: "scheduler", label: "Calling scheduler" }, { value: "sentiment", label: "AI call analysis" }]} />
                    <Button size="sm" variant="ghost" icon={RefreshCw} loading={loading} onClick={load} aria-label="Refresh" />
                </div>
            }
        >
            {!configured ? (
                <EmptyState icon={Activity} title="Run log not set up yet" description="Run supabase/migrations/shared/20261202_support_runs_ai_key.sql in Supabase to start recording automation runs." />
            ) : runs && runs.length === 0 ? (
                <EmptyState icon={Activity} title="No runs yet" description="Runs appear here as soon as a campaign places a call or a call is analysed." />
            ) : (
                <div className="divide-y" style={{ borderColor: "var(--line)" }}>
                    {(runs ?? []).map((r) => {
                        const Icon = r.workflow === "scheduler" ? PhoneOutgoing : Brain;
                        const d = r.details || {};
                        return (
                            <div key={r.id} className="py-2.5">
                                <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} className="flex w-full items-center gap-3 text-left">
                                    <Icon size={15} className={r.status === "error" ? "text-[#F87171]" : "text-[#2DD4BF]"} />
                                    <span className="w-[150px] shrink-0 text-[12px] text-white/45">{fmtDate(r.created_at, true)}</span>
                                    <span className="w-[170px] shrink-0 text-[12.5px] font-semibold text-white">{EVENT_LABEL[r.event] ?? r.event}</span>
                                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-white/65">{r.summary}</span>
                                    {r.workflow === "sentiment" && d.ai?.model && <Badge tone="slate">{d.ai.provider === "scalepods" ? "ScalePods AI" : d.ai.model}</Badge>}
                                    {r.status === "error" ? <Badge tone="red">error</Badge> : <Badge tone="green">ok</Badge>}
                                    {open === r.id ? <ChevronUp size={14} className="text-white/40" /> : <ChevronDown size={14} className="text-white/40" />}
                                </button>
                                {open === r.id && (
                                    <div className="mt-2 grid gap-2 pl-7 text-[12px] sm:grid-cols-2">
                                        {r.workflow === "sentiment" ? (
                                            <>
                                                <Info k="Call analysis preset" v={d.preset_id ?? "—"} />
                                                <Info k="Instructions used" v={d.prompt_source === "agent" ? "Your agent's own analysis instructions" : "Built-in default"} />
                                                <Info k="AI" v={d.ai ? `${d.ai.provider === "scalepods" ? "ScalePods shared key" : `Your ${d.ai.provider} key`} · ${d.ai.model}` : "Not needed (no conversation)"} />
                                                <Info k="Result" v={`${d.lead_status ?? "—"} · ${d.sentiment ?? "—"}${d.interest_score != null ? ` · interest ${d.interest_score}/100` : ""}`} />
                                                <div className="glass-inset rounded-lg px-3 py-2 sm:col-span-2">
                                                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/40">Lead stages it could choose from</p>
                                                    <p className="mt-1 text-white/80">{(d.stages_used ?? []).join(" · ") || "—"}</p>
                                                </div>
                                                {d.error && <Info k="Error" v={d.error} red />}
                                            </>
                                        ) : (
                                            <>
                                                <Info k="Call" v={`call_${d.call_no ?? "?"} · ${d.phone ?? ""}`} />
                                                {d.http_status ? <Info k="Vapi answered" v={`HTTP ${d.http_status}`} red /> : <Info k="Vapi status" v={d.vapi_status ?? "queued"} />}
                                                {r.call_id && <Info k="Vapi call id" v={r.call_id} />}
                                            </>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </Card>
    );
}

function Info({ k, v, red }: { k: string; v: string; red?: boolean }) {
    return (
        <div className="glass-inset min-w-0 rounded-lg px-3 py-2">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/40">{k}</p>
            <p className={red ? "mt-0.5 break-words text-[#FCA5A5]" : "mt-0.5 break-words text-white/85"}>{v}</p>
        </div>
    );
}
