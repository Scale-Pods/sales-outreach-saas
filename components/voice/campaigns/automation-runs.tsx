"use client";

import { Pager, usePaged } from "@/components/ui/pager";
import { pollWhileVisible } from "@/lib/platform/poll-while-visible";
import { useDateRange } from "@/components/ui/date-range-picker";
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
    lines_changed: "Call lines changed",
    lines_lowered: "Call lines lowered",
};

/**
 * What the automations did, straight from Supabase (voice_workflow_runs): every call the scheduler placed
 * or failed to place, and every analysis with the preset, lead stages, prompt and AI model it used —
 * so you can see the workflows follow your own settings.
 */
export function AutomationRuns() {
    const { query } = useDateRange();
    const [runs, setRuns] = useState<Run[] | null>(null);
    const [configured, setConfigured] = useState(true);
    const [wf, setWf] = useState("");
    const [open, setOpen] = useState<number | null>(null);
    const [loading, setLoading] = useState(false);
    const { rows: shownRuns, pager } = usePaged(runs ?? [], 15, `${wf}|${query}`);
    const load = () => {
        setLoading(true);
        fetch(`/api/voice/runs?${query}${wf ? `&workflow=${wf}` : ""}`, { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => (setRuns(d.runs ?? []), setConfigured(d.configured !== false)))
            .catch(() => setRuns([]))
            .finally(() => setLoading(false));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(load, [wf, query]);
    useEffect(() => {
        return pollWhileVisible(load, 20000);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wf, query]);

    return (
        <Card
            title="Automation runs"
            description="Every run of the calling scheduler and the AI call analysis, stored in your workspace. Open a row to see exactly which settings and AI model were used."
            icon={Activity}
            accent="#2DD4BF"
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    <Select className="w-[190px]" value={wf} onChange={(e) => setWf(e.target.value)} options={[{ value: "", label: "All automations" }, { value: "scheduler", label: "Calling scheduler" }, { value: "sentiment", label: "AI call analysis" }]} />
                    <Button size="sm" variant="ghost" icon={RefreshCw} loading={loading} onClick={load} aria-label="Refresh" />
                </div>
            }
        >
            {!configured ? (
                <EmptyState icon={Activity} title="Run log not set up yet" description="Run supabase/migrations/shared/20261202_support_runs_ai_key.sql in Supabase to start recording automation runs." />
            ) : runs && runs.length === 0 ? (
                <EmptyState icon={Activity} title="No runs in this period" description="Runs appear here as soon as a campaign places a call or a call is analysed." />
            ) : (
                <div className="divide-y" style={{ borderColor: "var(--line)" }}>
                    {shownRuns.map((r) => {
                        const Icon = r.workflow === "scheduler" ? PhoneOutgoing : Brain;
                        const d = r.details || {};
                        return (
                            <div key={r.id} className="py-2.5">
                                <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left sm:flex-nowrap">
                                    <Icon size={15} className={r.status === "error" ? "text-[#F87171]" : "text-success"} />
                                    <span className="shrink-0 text-[12px] text-fg-3 sm:w-[150px]">{fmtDate(r.created_at, true)}</span>
                                    <span className="shrink-0 text-[12.5px] font-semibold text-fg sm:w-[170px]">{EVENT_LABEL[r.event] ?? r.event}</span>
                                    <span className="order-last w-full min-w-0 truncate text-[12.5px] text-fg-2 sm:order-none sm:w-auto sm:flex-1">{r.summary}</span>
                                    {r.workflow === "sentiment" && d.ai?.model && <Badge tone="slate">{d.ai.model}</Badge>}
                                    {r.status === "error" ? <Badge tone="red">error</Badge> : <Badge tone="green">ok</Badge>}
                                    {open === r.id ? <ChevronUp size={14} className="text-fg-3" /> : <ChevronDown size={14} className="text-fg-3" />}
                                </button>
                                {open === r.id && (
                                    <div className="mt-2 grid gap-2 text-[12px] sm:grid-cols-2 sm:pl-7">
                                        {r.workflow === "sentiment" ? (
                                            <>
                                                <Info k="Call analysis preset" v={d.preset_id ?? "—"} />
                                                <Info k="Instructions used" v={d.prompt_source === "agent" ? "Your agent's own analysis instructions" : "Built-in default"} />
                                                <Info k="AI" v={d.ai ? (d.ai.provider === "none" ? "No AI key saved" : `Your ${d.ai.provider} key · ${d.ai.model}`) : "Not needed (no conversation)"} />
                                                <Info k="Result" v={`${d.lead_status ?? "—"} · ${d.sentiment ?? "—"}${d.interest_score != null ? ` · interest ${d.interest_score}/100` : ""}`} />
                                                <div className="glass-inset rounded-lg px-3 py-2 sm:col-span-2">
                                                    <p className="text-[11.5px] font-medium text-fg-3">Lead stages it could choose from</p>
                                                    <p className="mt-1 text-fg">{(d.stages_used ?? []).join(" · ") || "—"}</p>
                                                </div>
                                                {d.error && <Info k="Error" v={d.error} red />}
                                            </>
                                        ) : (
                                            <>
                                                <Info k="Call" v={`call_${d.call_no ?? "?"} · ${d.phone ?? ""}`} />
                                                {d.http_status ? <Info k="Provider answered" v={`HTTP ${d.http_status}`} red /> : <Info k="Provider status" v={d.vapi_status ?? "queued"} />}
                                                {r.call_id && <Info k="Call id" v={r.call_id} />}
                                            </>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
            {configured && <Pager {...pager} />}
        </Card>
    );
}

function Info({ k, v, red }: { k: string; v: string; red?: boolean }) {
    return (
        <div className="glass-inset min-w-0 rounded-lg px-3 py-2">
            <p className="text-[11.5px] font-medium text-fg-3">{k}</p>
            <p className={red ? "mt-0.5 break-words text-danger" : "mt-0.5 break-words text-fg"}>{v}</p>
        </div>
    );
}
