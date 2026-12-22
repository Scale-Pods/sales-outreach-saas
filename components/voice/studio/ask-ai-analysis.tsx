"use client";

import { useState } from "react";
import { Sparkles, Wand2 } from "lucide-react";
import { Button, Textarea, toast } from "@/components/saas/ui";
import { api } from "@/lib/voice/agents/client";
import { useVoicePlan } from "@/lib/platform/use-voice-plan";
import { PlanLock } from "./plan-lock";
import { AiUpdatesCounter } from "./ai-updates-counter";

export type AnalysisIdea = { purpose: string; statuses: string[]; positiveStatuses: string[] };

/** "Ask AI" for call analysis: suggests the lead stages and which count as a win. Shown to everyone, on for Basic and above. */
export function AskAiAnalysis({ agentId, flush, onResult }: { agentId: string; flush: () => Promise<boolean>; onResult: (v: AnalysisIdea) => void }) {
    const [runs, setRuns] = useState(0);
    const plan = useVoicePlan(runs);
    const locked = !!plan && !plan.limits.aiAnalysis;
    const [text, setText] = useState("");
    const [busy, setBusy] = useState(false);

    const run = async () => {
        setBusy(true);
        try {
            await flush();
            const r = await api<AnalysisIdea>(`/api/voice/agents/${agentId}/suggest-analysis`, { method: "POST", body: JSON.stringify({ instruction: text }) });
            onResult(r);
            toast("Call analysis set up", { description: `Stages: ${r.statuses.join(", ")}` });
        } catch (e) {
            toast("AI could not set up the analysis", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(false);
            setRuns((n) => n + 1);
        }
    };

    return (
        <div className="space-y-2">
            {locked && <PlanLock><b className="text-fg">Ask AI</b> creates lead stages and sentiment rules made for your business. It is on the Basic plan and above.</PlanLock>}
            <AiUpdatesCounter plan={plan} />
            <fieldset disabled={locked} className="glass-inset min-w-0 rounded-xl p-3.5 disabled:opacity-60">
                <p className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                    <Wand2 size={15} className="text-violet2" /> Ask AI to set up call analysis
                </p>
                <Textarea className="mt-2" rows={2} maxLength={2000} value={text} placeholder="e.g. We call people about rooftop solar. A win is a booked site survey." onChange={(e) => setText(e.target.value)} />
                <div className="mt-2 flex justify-end">
                    <Button size="sm" variant="primary" icon={Sparkles} loading={busy} onClick={run}>
                        Suggest my setup
                    </Button>
                </div>
            </fieldset>
        </div>
    );
}
