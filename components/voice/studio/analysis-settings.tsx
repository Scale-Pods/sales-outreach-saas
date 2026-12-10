"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Brain, Database, RefreshCw, RotateCcw, Send, Tags, Waves, Webhook, X } from "lucide-react";
import { Badge, Button, Callout, Card, Field, Input, SaveBar, Slider, Textarea, toast } from "@/components/saas/ui";
import { DEFAULT_ANALYSIS, DEFAULT_ANALYSIS_PROMPT } from "@/lib/voice/vapi/catalog";
import type { AnalysisSettings } from "@/lib/voice/vapi/catalog";
import { useAnalysisSettings, useVoiceApi } from "@/lib/voice/vapi/client";
import type { VoiceAgent } from "@/lib/voice/agents/templates";

const ACCENT = "#8B5CF6";

function ChipEditor({ values, onChange, placeholder, highlight, onToggleHighlight }: { values: string[]; onChange: (v: string[]) => void; placeholder: string; highlight?: string[]; onToggleHighlight?: (v: string) => void }) {
    const [draft, setDraft] = useState("");
    const add = () => {
        const v = draft.trim().replace(/\|/g, "/");
        if (!v || values.some((x) => x.toLowerCase() === v.toLowerCase())) return setDraft("");
        onChange([...values, v]);
        setDraft("");
    };
    return (
        <div className="space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
                {values.map((v) => {
                    const on = highlight?.includes(v);
                    return (
                        <span
                            key={v}
                            className="inline-flex h-8 items-center gap-1.5 rounded-full border pl-3 pr-1.5 text-[12.5px] font-medium"
                            style={{ color: on ? "rgb(var(--success))" : "var(--text-1)", background: on ? "rgba(16,185,129,0.12)" : "rgb(var(--tint) / 0.05)", borderColor: on ? "rgba(16,185,129,0.35)" : "rgb(var(--tint) / 0.12)" }}
                        >
                            {onToggleHighlight ? (
                                <button type="button" onClick={() => onToggleHighlight(v)} title="Toggle 'positive' (triggers alerts)">
                                    {v}
                                </button>
                            ) : (
                                v
                            )}
                            <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))} className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-tint/10">
                                <X size={12} />
                            </button>
                        </span>
                    );
                })}
            </div>
            <div className="flex gap-2">
                <Input value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} className="max-w-sm" />
                <Button variant="secondary" onClick={add} disabled={!draft.trim()}>
                    Add
                </Button>
            </div>
        </div>
    );
}

export function AnalysisSettingsPanel({ agents }: { agents: VoiceAgent[] }) {
    const [stored, , replace] = useAnalysisSettings();
    const [draft, setDraft] = useState<AnalysisSettings>(stored);
    const [dirty, setDirty] = useState(false);
    const [syncing, setSyncing] = useState(false);
    const api = useVoiceApi();
    useEffect(() => {
        if (!dirty) setDraft(stored);
    }, [stored, dirty]);
    const set = (p: Partial<AnalysisSettings>) => {
        setDraft((d) => ({ ...d, ...p }));
        setDirty(true);
    };
    const deployed = agents.filter((a) => a.externalId);

    const sync = async (settings: AnalysisSettings) => {
        if (!api.vapiConnected || deployed.length === 0) return 0;
        setSyncing(true);
        let ok = 0;
        for (const a of deployed) {
            try {
                await api.wireAnalysis(a.externalId!, settings);
                ok++;
            } catch (e) {
                toast(`Could not update ${a.name}`, { description: (e as Error).message, tone: "error" });
            }
        }
        setSyncing(false);
        return ok;
    };

    const save = async () => {
        if (draft.sentiments.length < 2 || draft.statuses.length < 2) return toast("Add at least two sentiments and two lead statuses", { tone: "error" });
        const clean = { ...draft, positive: draft.positive.filter((p) => draft.sentiments.includes(p)) };
        replace(clean);
        setDirty(false);
        // The call analysis (lib/voice/engine) reads these from the workspace settings in Supabase.
        await fetch("/api/voice/workspace", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                analysis_prompt: clean.analysisPrompt,
                sentiment_labels: clean.sentiments,
                lead_statuses: clean.statuses,
                positive_labels: clean.positive,
                short_call_seconds: clean.shortCallSeconds,
                alert_webhook_url: clean.alertWebhookUrl || null,
                crm_webhook_url: clean.crmWebhookUrl || null,
            }),
        })
            .then(async (r) => {
                if (!r.ok && r.status !== 503) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
            })
            .catch((e) => toast("Not saved to the workspace", { description: (e as Error).message, tone: "error" }));
        const n = await sync(clean);
        toast("Call analysis saved", { description: n ? `Pushed to ${n} Vapi agent${n === 1 ? "" : "s"}.` : "Applies to agents when you deploy them." });
    };

    return (
        <div className="space-y-5">
            <Card title="How call analysis works" icon={Waves} accent={ACCENT}>
                <div className="flex flex-wrap items-center gap-2 text-[12.5px]" style={{ color: "var(--text-2)" }}>
                    {[
                        { i: Waves, t: "Call ends in Vapi" },
                        { i: Webhook, t: "End-of-call report → ScalePods" },
                        { i: Brain, t: "AI applies your prompt & labels" },
                        { i: Database, t: "Saved to your workspace" },
                        { i: Send, t: "Alerts / CRM webhook" },
                    ].map((s, idx, arr) => (
                        <span key={s.t} className="flex items-center gap-2">
                            <span className="glass-inset inline-flex h-9 items-center gap-2 rounded-lg px-3">
                                <s.i size={14} style={{ color: ACCENT }} /> {s.t}
                            </span>
                            {idx < arr.length - 1 && <ArrowRight size={14} style={{ color: "var(--text-4)" }} />}
                        </span>
                    ))}
                </div>
                <p className="sp-hint">These settings are stored on each of your Vapi assistants (metadata), so the analysis workflow always uses your latest prompt and labels.</p>
            </Card>

            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
                <Card
                    title="Analysis prompt"
                    description="Instructions the AI follows to classify each call. {{company}} and {{agent_name}} are filled in automatically. The JSON output format is added for you."
                    icon={Brain}
                    accent={ACCENT}
                    actions={
                        <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => set({ analysisPrompt: DEFAULT_ANALYSIS_PROMPT })}>
                            Reset to default
                        </Button>
                    }
                >
                    <div className="space-y-4">
                        <Field label="Company name" hint="Used as {{company}} in the prompt.">
                            <Input value={draft.company} placeholder="Your company" onChange={(e) => set({ company: e.target.value })} />
                        </Field>
                        <Field label="Prompt" aside={`${draft.analysisPrompt.length.toLocaleString("en-US")} / 12,000`}>
                            <Textarea rows={18} maxLength={12000} value={draft.analysisPrompt} onChange={(e) => set({ analysisPrompt: e.target.value })} />
                        </Field>
                    </div>
                </Card>

                <div className="space-y-5">
                    <Card title="Sentiment labels" description="Click a label to mark it positive (positive labels trigger alerts)." icon={Tags} accent="#10B981">
                        <ChipEditor
                            values={draft.sentiments}
                            onChange={(v) => set({ sentiments: v })}
                            placeholder="e.g. excited"
                            highlight={draft.positive}
                            onToggleHighlight={(v) => set({ positive: draft.positive.includes(v) ? draft.positive.filter((x) => x !== v) : [...draft.positive, v] })}
                        />
                    </Card>
                    <Card title="Lead statuses" description="The AI must pick exactly one of these for every call." icon={Tags} accent="#3B82F6">
                        <ChipEditor values={draft.statuses} onChange={(v) => set({ statuses: v })} placeholder="e.g. Demo Requested" />
                    </Card>
                    <Card title="Rules" icon={RefreshCw} accent="#F59E0B">
                        <Field label="Treat calls shorter than this as no-contact" hint="Unless the AI found a real conversation or booking.">
                            <Slider value={draft.shortCallSeconds} min={0} max={60} onChange={(v) => set({ shortCallSeconds: v })} format={(v) => `${v}s`} />
                        </Field>
                    </Card>
                </div>
            </div>

            <Card title="Where results go" description="Results always appear in Calls & sentiment. Optionally post them to your own tools too." icon={Webhook} accent="#F59E0B">
                <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Positive-call alert webhook" hint="POSTed when a call is classified with a positive label — e.g. a Slack, Zapier or Make webhook.">
                        <Input mono value={draft.alertWebhookUrl} placeholder="https://hooks.zapier.com/…" onChange={(e) => set({ alertWebhookUrl: e.target.value })} />
                    </Field>
                    <Field label="CRM webhook (every call)" hint="POSTed for every analysed call — e.g. a Zoho Flow / Zapier webhook that updates the lead in Zoho CRM.">
                        <Input mono value={draft.crmWebhookUrl} placeholder="https://flow.zoho.com/…" onChange={(e) => set({ crmWebhookUrl: e.target.value })} />
                    </Field>
                </div>
            </Card>

            {!api.vapiConnected && <Callout tone="amber">Connect Vapi (Vapi setup tab) so these settings can be pushed to your agents.</Callout>}

            <SaveBar
                onSave={save}
                saving={syncing}
                onReset={
                    dirty
                        ? () => {
                              setDraft(stored);
                              setDirty(false);
                          }
                        : undefined
                }
                note={dirty ? "Unsaved changes — saving also updates every deployed Vapi agent." : `${deployed.length} deployed agent${deployed.length === 1 ? "" : "s"} use these settings.`}
            />
            <div className="flex justify-end">
                <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => (setDraft(DEFAULT_ANALYSIS), setDirty(true))}>
                    Restore all defaults
                </Button>
                {deployed.length > 0 && (
                    <Badge tone="slate" className="ml-2 self-center">
                        {deployed.length} synced agent{deployed.length === 1 ? "" : "s"}
                    </Badge>
                )}
            </div>
        </div>
    );
}
