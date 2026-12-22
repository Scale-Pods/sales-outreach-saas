"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
    ArrowLeft, ArrowRight, Bot, Brain, CalendarCheck, Check, CheckCircle2, CloudUpload, ExternalLink, Loader2, PhoneCall, PhoneForwarded, PhoneOff, RefreshCw, Rocket, Search,
    Plus, Settings2, Sparkles, Timer, UserCog, XCircle,
} from "lucide-react";
import { Badge, Button, Callout, Card, ChoiceCard, Field, Input, Select, Slider, Stepper, Textarea, Toggle, ToggleRow, fmtDate, toast, Checkbox, cx } from "@/components/saas/ui";
import { VAPI_BACKGROUND, VAPI_LANGUAGES, VAPI_MODELS } from "@/lib/voice/vapi/catalog";
import { useVoiceApi } from "@/lib/voice/vapi/client";
import type { VapiNumber } from "@/lib/voice/vapi/client";
import { TEMPLATES, inboundPromptOf, LEAD_VARIABLES, extractVariables, fillAgentVariables, leadVariables, DEFAULT_NOT_PICKED, NOT_PICKED_OPTIONS, danglingVariables, variablesMissingFromPrompt, variablesSignature } from "@/lib/voice/agents/agent";
import { inboundGreetingFor, inboundScriptFor } from "@/lib/voice/agents/inbound-scripts";
import type { AgentAnalysis, AgentConfig, AgentRow } from "@/lib/voice/agents/agent";
import { agentApi } from "@/lib/voice/agents/client";
import { ANALYSIS_PRESETS, presetAnalysis, presetById, customAnalysis } from "@/lib/voice/agents/analysis-presets";
import { VariableLegend, VariableTextarea } from "./variable-picker";
import { VoiceLibrary } from "./voice-library";
import { DialnexaVoice } from "./dialnexa-voice";
import { STACKS } from "@/lib/voice/stack";
import { KnowledgePanel } from "./knowledge-panel";
import { AskAiPrompt } from "./ask-ai-prompt";
import { CustomPresetModal, PresetDetailsModal } from "./preset-details";
import { PlanLock } from "./plan-lock";
import { StepGuide } from "./step-guide";
import { Pager, usePaged } from "@/components/ui/pager";
import { AgentCost } from "@/components/voice/costs/agent-cost";
import { MaqsamRates } from "@/components/voice/costs/maqsam-rates";
import { DialnexaCost } from "@/components/voice/costs/dialnexa-cost";
import { AskAiAnalysis } from "./ask-ai-analysis";
import { useVoicePlan } from "@/lib/platform/use-voice-plan";
import { useSetupFlags } from "@/lib/voice/setup/guide-bus";

/** Tells the setup guide the user finished the agent (it moves on by itself). */
const announceFinished = () => window.dispatchEvent(new Event("sp:agent-finished"));

const ACCENT = "#8B5CF6";
export const WIZARD_STEPS = ["Basics", "Voice", "Prompt & knowledge", "Behaviour & tools", "Phone number", "Call analysis", "Deploy & test"];
const ANALYSIS_STEP = 5;
// the same categories the template gallery uses, so an agent shows the one it was made from
const USE_CASES = [...new Set(TEMPLATES.map((t) => t.category)), "Custom"];

type Row = AgentRow;

/**
 * Agent builder. Every edit is autosaved to Supabase (voice_agents) — nothing lives only in the
 * browser. Order: basics → voice → prompt & knowledge → behaviour → number → call analysis
 * (sentiment settings for this agent) → deploy to Vapi → test call with the prompt's variables.
 */
export function AgentWizard({ initial, onClose, onOpenSetup, onChanged }: { initial: Row; onClose: () => void; onOpenSetup: () => void; onChanged: () => void }) {
    const [row, setRow] = useState<Row>(initial);
    const plan = useVoicePlan();
    const locked = plan?.limits.advancedSettings === false;
    const transferLocked = plan?.limits.callTransfer === false;
    const [step, setStep] = useState(Math.min(initial.step ?? 0, WIZARD_STEPS.length - 1));
    const { stack } = useVoiceApi();
    const dialnexa = stack === "dialnexa"; // Dialnexa agents have their own voices and fewer switches
    const provider = STACKS[stack].voice;
    const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "error">("idle");
    // ready knowledge sources (null until the panel has loaded); the step needs at least one
    const [kbReady, setKbReady] = useState<number | null>(initial.kb?.ready ?? null);
    const onKbReady = useCallback((n: number) => {
        setKbReady(n);
        setRow((x) => ({ ...x, kb: { ...(x.kb ?? { sources: 0, chunks: 0 }), ready: n } }));
    }, []);
    const dirty = useRef<Record<string, unknown>>({});
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const flush = useCallback(async (extra: Record<string, unknown> = {}) => {
        if (timer.current) clearTimeout(timer.current);
        const patch = { ...dirty.current, ...extra };
        dirty.current = {};
        if (!Object.keys(patch).length) return true;
        setSaving("saving");
        try {
            const r = await agentApi.save(initial.id, patch);
            setRow((x) => ({ ...x, variables: r.agent.variables, updated_at: r.agent.updated_at, step: r.agent.step }));
            setSaving("saved");
            return true;
        } catch (e) {
            setSaving("error");
            toast("Not saved", { description: (e as Error).message, tone: "error" });
            return false;
        }
    }, [initial.id]);
    const queue = (patch: Record<string, unknown>) => {
        Object.assign(dirty.current, patch);
        setSaving("saving");
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => flush(), 700);
    };
    useEffect(() => () => void flush(), [flush]);

    const c = row.config;
    // always build on the newest config, so two edits in the same tick never overwrite each other
    const latest = useRef(row.config);
    latest.current = row.config;
    const up = (p: Partial<AgentConfig>) => {
        const config = { ...latest.current, ...p };
        latest.current = config;
        setRow((x) => ({ ...x, config, variables: extractVariables(config) }));
        queue({ config });
    };
    const upTools = (p: Partial<AgentConfig["tools"]>) => up({ tools: { ...c.tools, ...p } });
    const upRow = (p: Partial<Pick<Row, "name" | "ring_timeout_seconds" | "phone_number_id">>) => {
        setRow((x) => ({ ...x, ...p }));
        queue(p);
    };
    const upAnalysis = (p: Partial<AgentAnalysis>) => {
        const analysis = { ...row.analysis, ...p };
        setRow((x) => ({ ...x, analysis }));
        queue({ analysis });
    };

    // Prompt in sync with the knowledge base and variables? (highlighted in Prompt & knowledge)
    const [kbSig, setKbSig] = useState<string | null>(null);
    useEffect(() => {
        // first time we know the knowledge base: remember it as what the current prompt was written for
        if (kbSig !== null && !latest.current.promptSync) up({ promptSync: { kb: kbSig, vars: variablesSignature(latest.current) } });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kbSig]);
    const promptStale: string[] = (() => {
        const why: string[] = [];
        const sync = c.promptSync;
        if (kbSig !== null && sync && sync.kb !== kbSig) why.push("Your knowledge base changed (sources or FAQs added or removed)");
        const missing = variablesMissingFromPrompt(c);
        if (missing.length) why.push(`Variables used in your greeting but not in the prompt: ${missing.map((v) => `{{${v}}}`).join(", ")}`);
        const dangling = danglingVariables(c.systemPrompt);
        if (dangling.length) why.push(`Variables just added at the end of the prompt, not used in a sentence: ${dangling.map((v) => `{{${v}}}`).join(", ")}`);
        else if (sync && sync.vars !== variablesSignature(c) && !missing.length) why.push("Your variables changed since the prompt was written");
        return why;
    })();

    const hear = (text: string) => fillAgentVariables(text, c).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => LEAD_VARIABLES.find((v) => v.key === k)?.sample ?? `[${k}]`);

    const validate = (i: number): string | null => {
        if (i === 0) {
            if (!row.name.trim()) return "Give the agent a name";
            if (!c.personaName.trim()) return "Enter the name the agent introduces itself with";
            if (!c.businessName.trim()) return "Enter your company name";
            if (c.useCase === "Custom" && c.customUseCase.trim().length < 10) return "Describe what this agent does (Custom use case)";
            if (c.direction !== "inbound" && !c.firstMessage.trim()) return "Write the first message";
            if (c.direction !== "outbound" && !c.inboundFirstMessage.trim()) return "Write the greeting for incoming calls";
        }
        if (i === 1 && !dialnexa && !c.voice?.voiceId) return "Pick a voice"; // Dialnexa has a default voice
        if (i === 2 && !kbReady) return "Add at least one knowledge source (website, FAQs, a document or text) and wait until it shows ready";
        if (i === 2 && c.direction !== "inbound" && c.systemPrompt.trim().length < 40) return "Write a system prompt (at least 40 characters), or use Ask AI";
        if (i === 4 && !row.phone_number_id && stack !== "maqsam_vapi") return "Pick the phone number this agent calls from";
        if (i === ANALYSIS_STEP && (!row.analysis.sentiment_labels?.length || !row.analysis.lead_statuses?.length)) return "Add at least one sentiment and one lead status";
        return null;
    };
    // Leaving "Prompt & knowledge" after the knowledge base changed: highlight the prompt once and ask if it was updated
    const [promptNudge, setPromptNudge] = useState(false);
    const nudged = useRef(false);
    useEffect(() => {
        if (!promptStale.length) {
            nudged.current = false;
            setPromptNudge(false);
        }
    }, [promptStale.length]);
    const go = async (to: number) => {
        if (step === 2 && to > 2 && promptStale.length && !nudged.current && c.direction !== "inbound") {
            nudged.current = true;
            setPromptNudge(true);
            document.getElementById("sp-prompt-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
            return toast("Did you update the prompt after changing the knowledge base?", {
                description: "Your knowledge base changed since the prompt was written. Update the prompt (Ask AI can do it), or press Next again to continue as it is.",
                tone: "warning",
            });
        }
        if (to > step) {
            for (let i = step; i < to; i++) {
                const err = validate(i);
                if (err) {
                    setStep(i);
                    return toast(err, { tone: "error" });
                }
            }
        }
        const reached = Math.max(row.step ?? 0, to);
        setStep(to);
        setRow((x) => ({ ...x, step: reached }));
        await flush({ step: reached });
        onChanged();
    };

    return (
        <div className="space-y-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                    <Button variant="secondary" icon={ArrowLeft} aria-label="Back to agents" onClick={async () => (await flush(), onChanged(), onClose())} />
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="truncate text-[20px] font-semibold tracking-[-0.025em] text-fg">{row.name || "Untitled agent"}</h1>
                            {row.vapi_assistant_id ? <Badge tone="green" dot>Live in {provider}</Badge> : <Badge tone="slate" dot>Draft</Badge>}
                        </div>
                        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>
                            Step {step + 1} of {WIZARD_STEPS.length} · {WIZARD_STEPS[step]}
                            {row.deployed_at && ` · deployed ${fmtDate(row.deployed_at, true)}`}
                        </p>
                    </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: saving === "error" ? "rgb(var(--danger))" : "var(--text-3)" }}>
                    {saving === "saving" ? <Loader2 size={13} className="animate-spin" /> : saving === "error" ? <XCircle size={13} /> : <CloudUpload size={13} />}
                    {saving === "saving" ? "Saving…" : saving === "error" ? "Not saved" : "All changes saved to your workspace"}
                </span>
            </div>

            <div className="glass rounded-2xl px-5 py-4">
                <Stepper steps={WIZARD_STEPS} current={step} onStep={(i) => (i <= (row.step ?? 0) + 1 ? go(i) : toast("Finish the steps in order", { tone: "info" }))} />
            </div>

            <StepGuide key={step} step={step} fromScratch={!c.templateId} />

            {step === 0 && (
                <Card title="Who is calling?" description="The agent's identity and how every call starts." icon={UserCog} accent={ACCENT}>
                    <div className="grid gap-4 md:grid-cols-2">
                        <Field label="Agent name (internal)" required hint={`Shown in ScalePods and ${provider}. Max 40 characters.`}>
                            <Input maxLength={40} value={row.name} onChange={(e) => upRow({ name: e.target.value })} />
                        </Field>
                        <Field label="Use case">
                            <Select
                                value={c.useCase}
                                onChange={(e) => up({ useCase: e.target.value })}
                                // agents imported or made earlier can carry a name that is not in the list
                                options={USE_CASES.includes(c.useCase) ? USE_CASES : [c.useCase, ...USE_CASES]}
                            />
                        </Field>
                        <Field label="What does this agent do?" required={c.useCase === "Custom"} className="md:col-span-2" hint="In your own words: who it calls or answers, why, and what a good call ends with. Ask AI uses this to write the prompt.">
                            <Textarea
                                rows={3}
                                maxLength={1000}
                                value={c.customUseCase}
                                placeholder={TEMPLATES.find((t) => t.id === c.templateId)?.description ?? "e.g. Calls people who filled our home-loan form, checks their income and city, and books a call with a loan officer."}
                                onChange={(e) => up({ customUseCase: e.target.value })}
                            />
                        </Field>
                        <Field label="Agent's name on the call" required hint="Fills {{agent_name}} — e.g. Sarah.">
                            <Input maxLength={40} value={c.personaName} onChange={(e) => up({ personaName: e.target.value })} />
                        </Field>
                        <Field label="Your company" required hint="Fills {{business_name}} — the company the agent calls for.">
                            <Input maxLength={80} value={c.businessName} placeholder="e.g. ScalePods" onChange={(e) => up({ businessName: e.target.value })} />
                        </Field>
                        <Field
                            label="Call direction"
                            hint={
                                c.direction === "inbound"
                                    ? "Answers calls to its phone number. Callers are unknown, so it greets them and asks their name."
                                    : c.direction === "both"
                                      ? "Calls your campaign leads and also answers calls to its phone number, with a separate greeting for each."
                                      : "Calls the leads in your campaigns. Calls to its number are answered by it too."
                            }
                        >
                            <Select value={c.direction} onChange={(e) => up({ direction: e.target.value as AgentConfig["direction"] })} options={[{ value: "outbound", label: "Outbound — the agent calls leads" }, { value: "inbound", label: "Inbound — answers calls" }, { value: "both", label: "Both — calls leads and answers calls" }]} />
                        </Field>
                        {!dialnexa && (
                            <Field label="Conversation language">
                                <Select value={c.language} onChange={(e) => up({ language: e.target.value })} options={VAPI_LANGUAGES.map((l) => l.label)} />
                            </Field>
                        )}
                        {c.direction !== "inbound" && (
                            <>
                                <Field label={c.direction === "both" ? "First message on outgoing calls" : "First message"} className="md:col-span-2" hint="What the agent says the moment the lead picks up. Lead details like {{first_name}} come from your campaign sheet.">
                                    <VariableTextarea value={c.firstMessage} onChange={(v) => up({ firstMessage: v })} extra={row.variables} />
                                </Field>
                                <div className="md:col-span-2">
                                    <p className="mb-1 text-[11.5px] font-medium " style={{ color: "var(--text-3)" }}>A lead will hear</p>
                                    <p className="glass-inset rounded-xl px-3.5 py-3 text-[13.5px] text-fg">“{hear(c.firstMessage)}”</p>
                                </div>
                            </>
                        )}
                        {c.direction !== "outbound" && (
                            <>
                                <Field label="Greeting on incoming calls" className="md:col-span-2" hint="What the agent says when it answers. The caller is unknown, so only {{agent_name}} and {{business_name}} work here.">
                                    <VariableTextarea value={c.inboundFirstMessage} onChange={(v) => up({ inboundFirstMessage: v })} extra={[]} />
                                </Field>
                                {leadVariables(extractVariables({ firstMessage: c.inboundFirstMessage, systemPrompt: "", voicemailMessage: "" })).length > 0 && (
                                    <div className="md:col-span-2">
                                        <Callout tone="amber">
                                            Incoming callers aren&apos;t in your leads sheet, so lead details like {"{{first_name}}"} will be blank here. Use only {"{{agent_name}}"} and {"{{business_name}}"}.
                                        </Callout>
                                    </div>
                                )}
                                <div className="md:col-span-2">
                                    <p className="mb-1 text-[11.5px] font-medium " style={{ color: "var(--text-3)" }}>A caller will hear</p>
                                    <p className="glass-inset rounded-xl px-3.5 py-3 text-[13.5px] text-fg">“{hear(c.inboundFirstMessage)}”</p>
                                </div>
                            </>
                        )}
                    </div>
                </Card>
            )}

            {step === 1 && (dialnexa ? <DialnexaVoice c={c} up={up} locked={!!locked} /> : <VoiceLibrary c={c} up={up} />)}

            {step === 2 && (
                <div className="space-y-5">
                    <Card title="Prompt" description="How the agent thinks and talks. Identity (name + company) and tool rules are added automatically." icon={Brain} accent={ACCENT}>
                        <div className="grid gap-4 md:grid-cols-3">
                            {!dialnexa && (
                                <>
                            {locked && <div className="md:col-span-3"><PlanLock>Model and temperature settings are on paid plans. Your agent uses the recommended ones.</PlanLock></div>}
                            <fieldset disabled={locked} className="contents [&:disabled>*]:opacity-60">
                            <Field label="LLM provider">
                                <Select
                                    value={c.llmProvider}
                                    onChange={(e) => {
                                        const p = VAPI_MODELS.find((x) => x.provider === e.target.value)!;
                                        up({ llmProvider: p.provider, model: p.models[0] });
                                    }}
                                    options={VAPI_MODELS.map((p) => ({ value: p.provider, label: p.label }))}
                                />
                            </Field>
                            <Field label="Model">
                                <Select value={c.model} onChange={(e) => up({ model: e.target.value })} options={VAPI_MODELS.find((p) => p.provider === c.llmProvider)?.models ?? []} />
                            </Field>
                            <Field label="Temperature">
                                <Slider value={c.temperature} min={0} max={1} step={0.1} onChange={(v) => up({ temperature: v })} format={(v) => v.toFixed(1)} />
                            </Field>
                            </fieldset>
                                </>
                            )}
                            {c.direction !== "inbound" && (
                                <>
                            <div id="sp-prompt-box" className={cx("md:col-span-3 rounded-xl transition-shadow", promptNudge && "ring-2 ring-amber-400/70 ring-offset-2 ring-offset-transparent")}>
                                {promptNudge && <p className="mb-2 text-[12.5px] font-semibold text-amber-500">Still to do: did you update the prompt after changing the knowledge base? Update it here, or press Next again to continue as it is.</p>}
                                <AskAiPrompt
                                    agentId={row.id}
                                    current={c.systemPrompt}
                                    kbReady={kbReady ?? 0}
                                    stale={promptStale}
                                    onApply={(p, fromAi) => {
                                        const next = { ...latest.current, systemPrompt: p };
                                        up({ systemPrompt: p, ...(fromAi && kbSig !== null ? { promptSync: { kb: kbSig, vars: variablesSignature(next) } } : {}) });
                                    }}
                                    onDismissStale={() => kbSig !== null && up({ promptSync: { kb: kbSig, vars: variablesSignature(c) } })}
                                />
                            </div>
                            <Field label="System prompt" className="md:col-span-3" aside={`${c.systemPrompt.length} chars`}>
                                <VariableTextarea
                                    rows={14}
                                    value={c.systemPrompt}
                                    extra={row.variables}
                                    placeholder={"# Goal\nQualify {{first_name}} at {{company}} and book a demo.\n\n# Conversation flow\n1. …\n\n# Rules\n- Keep answers under 2 sentences\n- Never invent prices — use the knowledge base"}
                                    onChange={(v) => up({ systemPrompt: v })}
                                />
                            </Field>
                                </>
                            )}
                            {c.direction !== "outbound" && (
                                <>
                                    <div className="md:col-span-3 border-t border-line pt-4">
                                        <p className="text-[14px] font-semibold text-fg">Inbound script (when someone calls you)</p>
                                        <p className="mt-0.5 text-[12px] leading-relaxed text-fg-3">
                                            {c.direction === "both"
                                                ? `Deploy creates a second agent in ${provider} for incoming calls with this script, and attaches your number to it. Campaigns keep calling with the outbound script.`
                                                : "The caller is unknown, so this script asks for their name, number, e-mail and details before helping."}
                                        </p>
                                    </div>
                                    <div className="md:col-span-3">
                                        <AskAiPrompt agentId={row.id} target="inbound" current={inboundPromptOf(c)} kbReady={kbReady ?? 0} onApply={(p) => up({ inboundSystemPrompt: p })} />
                                    </div>
                                    <Field label="Inbound system prompt" className="md:col-span-3" aside={`${inboundPromptOf(c).length} chars`}>
                                        <VariableTextarea rows={14} value={inboundPromptOf(c)} extra={[]} onChange={(v) => up({ inboundSystemPrompt: v })} />
                                    </Field>
                                    <div className="md:col-span-3">
                                        <Button variant="ghost" size="sm" onClick={() => (up({ inboundSystemPrompt: inboundScriptFor(c.templateId, c.useCase), inboundFirstMessage: inboundGreetingFor(c.templateId, c.useCase) }), toast("Ready-made inbound script restored"))}>
                                            Use the ready-made inbound script
                                        </Button>
                                    </div>
                                </>
                            )}
                            <div className="md:col-span-3">
                                <VariableLegend vars={row.variables} />
                            </div>
                        </div>
                    </Card>
                    <KnowledgePanel agentId={row.id} deployedAt={row.deployed_at} onReady={onKbReady} onSignature={setKbSig} />
                </div>
            )}

            {step === 3 && (
                <div className="grid gap-5 lg:grid-cols-2">
                    <Card title="Call behaviour" icon={Settings2} accent={ACCENT}>
                        <div className="space-y-5">
                            <Field label="Ring timeout" hint="After this many seconds of ringing the call is saved as “no answer”. Used for campaign and test calls.">
                                <Slider value={row.ring_timeout_seconds} min={10} max={60} onChange={(v) => upRow({ ring_timeout_seconds: v })} format={(v) => `${v}s`} />
                            </Field>
                            <Field label="Maximum call length">
                                <Slider value={c.maxDurationMinutes} min={1} max={dialnexa ? 30 : 30} onChange={(v) => up({ maxDurationMinutes: v })} format={(v) => `${v} min`} />
                            </Field>
                            <Field label="Hang up after silence" hint="Ends the call when nobody speaks for this long.">
                                <Slider value={dialnexa ? Math.min(30, Math.max(15, c.silenceTimeoutSeconds)) : c.silenceTimeoutSeconds} min={dialnexa ? 15 : 10} max={dialnexa ? 30 : 60} onChange={(v) => up({ silenceTimeoutSeconds: v })} format={(v) => `${v}s`} />
                            </Field>
                            {locked && <PlanLock>Interruption and background sound are on paid plans.</PlanLock>}
                            <fieldset disabled={locked} className="space-y-5 disabled:opacity-60">
                            {!dialnexa && <Field label="Interruption sensitivity" hint="Higher = the agent stops talking sooner when the lead speaks.">
                                <Slider value={c.interruption} min={0} max={1} step={0.1} onChange={(v) => up({ interruption: v })} format={(v) => v.toFixed(1)} />
                            </Field>}
                            <Field label="Background sound">
                                <Select value={c.backgroundSound} onChange={(e) => up({ backgroundSound: e.target.value })} options={dialnexa ? VAPI_BACKGROUND.filter((b) => b.value === "off" || b.value === "office") : VAPI_BACKGROUND} />
                            </Field>
                            </fieldset>
                            {!dialnexa && (
                                <Field label="End-call phrases" hint="Comma-separated. The call ends when the agent says one of these.">
                                    <Input value={c.endCallPhrases} onChange={(e) => up({ endCallPhrases: e.target.value })} />
                                </Field>
                            )}
                        </div>
                        <div className="mt-4 border-t" style={{ borderColor: "var(--line)" }}>
                            <ToggleRow title="Voicemail detection" description="Detects answering machines and voicemail. With no message below, the agent hangs up the moment it hears one." checked={c.voicemail} onChange={(v) => up({ voicemail: v })} />
                            {c.voicemail && (
                                <Field label="Voicemail message (optional — leave empty to hang up straight away)" className="pb-3">
                                    <Input value={c.voicemailMessage} placeholder="Hi {{first_name}}, it's {{agent_name}} from {{business_name}} — I'll try you again later." onChange={(e) => up({ voicemailMessage: e.target.value })} />
                                    {c.voicemailMessage && (
                                        <div className="mt-1.5 flex justify-end">
                                            <Button size="sm" variant="ghost" onClick={() => up({ voicemailMessage: "" })}>Clear message</Button>
                                        </div>
                                    )}
                                </Field>
                            )}
                            {dialnexa && (
                                <ToggleRow
                                    title="Post-call data"
                                    description="After each call, bring back the transcript, summary and sentiment so your reports and lead statuses fill in. Switch it off and calls are still placed and billed, but nothing is analysed."
                                    checked={c.dialnexa?.postCallData !== false}
                                    onChange={(v) => up({ dialnexa: { ...(c.dialnexa ?? {}), postCallData: v } })}
                                />
                            )}
                            {!dialnexa && <ToggleRow title="Record calls" description="Needed to play calls back in Call logs." checked={c.recording} onChange={(v) => up({ recording: v })} />}
                        </div>
                    </Card>
                    <Card title="Tools & actions" description={`Real ${provider} tools added to the agent on deploy.`} icon={Sparkles} accent="#F59E0B">
                        <div className="space-y-2.5">
                            {[
                                { k: "endCall" as const, icon: PhoneOff, t: "End call", d: "The agent hangs up when the conversation is done." },
                                { k: "transfer" as const, icon: PhoneForwarded, t: transferLocked ? "Transfer to a human · Basic plan and above" : "Transfer to a human", d: "Forwards the live call to your number." },
                                { k: "knowledgeBase" as const, icon: Search, t: "Search knowledge base", d: "Always on: the agent looks up your website, FAQs and documents during the call." },
                            ].map((tool) => (
                                <div key={tool.k} className="glass-inset flex items-center gap-3 rounded-xl px-3.5 py-3">
                                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" style={{ background: "rgba(245,158,11,0.12)", color: "rgb(var(--warning))" }}>
                                        <tool.icon size={15} />
                                    </span>
                                    <div className="min-w-0 flex-1">
                                        <p className="text-[13px] font-medium text-fg">{tool.t}</p>
                                        <p className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>{tool.d}</p>
                                    </div>
                                    <Toggle size="sm" checked={tool.k === "knowledgeBase" ? true : tool.k === "transfer" && transferLocked ? false : !!c.tools[tool.k]} onChange={(v) => (tool.k === "knowledgeBase" ? toast("The knowledge base search is always on", { tone: "info" }) : tool.k === "transfer" && transferLocked ? toast("Transfer to a human is on the Basic plan and above", { description: "Upgrade in Billing to let the agent hand live calls to your team.", tone: "info" }) : upTools({ [tool.k]: v }))} label={tool.t} />
                                </div>
                            ))}
                            {c.tools.transfer && !transferLocked && (
                                <div className="grid gap-2 pt-1 md:grid-cols-2">
                                    <Field label="Transfer to (with country code)">
                                        <Input mono value={c.tools.transferNumber} placeholder="+14155550123" onChange={(e) => upTools({ transferNumber: e.target.value })} />
                                    </Field>
                                    <Field label="What the agent says before transferring">
                                        <Input value={c.tools.transferMessage} onChange={(e) => upTools({ transferMessage: e.target.value })} />
                                    </Field>
                                </div>
                            )}
                            <Callout tone="slate">Sentiment, lead status and the call note are created after every call — you set them up in the <b>Call analysis</b> step.</Callout>
                        </div>
                    </Card>
                </div>
            )}

            {step === 4 && <NumberStep row={row} upRow={upRow} onOpenSetup={onOpenSetup} />}
            {step === 5 && <AnalysisStep row={row} upAnalysis={upAnalysis} flush={flush} />}
            {step === 6 && <DeployStep row={row} setRow={setRow} flush={flush} onChanged={onChanged} up={up} onFinish={async () => (await flush(), onChanged(), announceFinished(), onClose())} />}

            <div className="glass-strong sticky bottom-0 z-20 flex items-center justify-between gap-3 rounded-2xl px-4 py-3 lg:mr-[76px]">
                <Button variant="ghost" icon={ArrowLeft} disabled={step === 0} onClick={() => go(step - 1)}>
                    Back
                </Button>
                <span className="hidden text-[12px] sm:block" style={{ color: "var(--text-3)" }}>
                    {WIZARD_STEPS[step]}
                </span>
                {step < WIZARD_STEPS.length - 1 ? (
                    <Button variant="primary" iconRight={ArrowRight} onClick={() => go(step + 1)}>
                        Save & continue
                    </Button>
                ) : (
                    <Button variant="success" icon={Check} disabled={!row.vapi_assistant_id} title={row.vapi_assistant_id ? undefined : `Deploy the agent to ${provider} first`} onClick={async () => { if (!row.vapi_assistant_id) return; await flush(); onChanged(); announceFinished(); onClose(); }}>
                        Finish
                    </Button>
                )}
            </div>
        </div>
    );
}

function NumberStep({ row, upRow, onOpenSetup }: { row: Row; upRow: (p: { phone_number_id: string | null }) => void; onOpenSetup: () => void }) {
    const api = useVoiceApi();
    const account = STACKS[api.stack].voice;
    const [numbers, setNumbers] = useState<VapiNumber[] | null>(null);
    const pagedNumbers = usePaged(numbers ?? [], 6);
    const [loading, setLoading] = useState(false);
    const load = async () => {
        setLoading(true);
        try {
            const n = (await api.listNumbers()).numbers;
            setNumbers(n);
            if (!row.phone_number_id && n.length === 1) upRow({ phone_number_id: n[0].id });
        } catch (e) {
            setNumbers([]);
            toast("Could not load numbers", { description: (e as Error).message, tone: "error" });
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => {
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <Card
            title="Phone number"
            description={`The number this agent calls leads from (and answers, for inbound). It is attached to the agent in ${account} when you deploy.`}
            icon={PhoneCall}
            accent={ACCENT}
            actions={
                <Button size="sm" variant="ghost" icon={RefreshCw} loading={loading} onClick={load}>
                    Refresh
                </Button>
            }
        >
            {numbers === null ? (
                <p className="py-6 text-center text-[13px]" style={{ color: "var(--text-3)" }}>Loading numbers from your {account} account…</p>
            ) : numbers.length === 0 ? (
                <Callout tone="amber" title={`No phone number in your ${account} account yet`}>
                    {api.stack === "dialnexa"
                        ? "Buy a number in Setup, in India or another country (Dialnexa sells them directly, no Twilio needed), then come back and press Refresh."
                        : api.stack === "maqsam_vapi"
                          ? "Your Maqsam number is being arranged by ScalePods, so you can continue without it. When we connect it, it is attached to this agent automatically."
                          : "Connect a number first in Setup → step 4: we import your Twilio number into Vapi for you. Then come back and press Refresh."}{api.stack !== "maqsam_vapi" && (
                        <>
                            {" "}
                            <button type="button" className="font-semibold text-violet2 hover:underline" onClick={onOpenSetup}>
                                Open Setup →
                            </button>
                        </>
                    )}
                </Callout>
            ) : (
                <div className="grid gap-3 md:grid-cols-2">
                    {pagedNumbers.rows.map((n) => (
                        <ChoiceCard key={n.id} accent={ACCENT} selected={row.phone_number_id === n.id} onClick={() => upRow({ phone_number_id: n.id })}>
                            <p className="font-mono text-[15px] font-semibold text-fg">{n.number}</p>
                            <p className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>
                                {n.name ?? "Unnamed"} · {n.provider}
                            </p>
                            {n.shared && (
                                <p className="mt-2 text-[11.5px]" style={{ color: "rgb(var(--warning))" }}>
                                    Shared number: it can place calls but cannot answer incoming calls.{row.config.direction !== "outbound" ? " Pick a number that is not shared for this agent." : ""}
                                </p>
                            )}
                            {n.assistantId && n.assistantId !== row.vapi_assistant_id && <p className="mt-2 text-[11.5px]" style={{ color: "rgb(var(--warning))" }}>Attached to another agent — deploying moves it here.</p>}
                        </ChoiceCard>
                    ))}
                </div>
            )}
            {numbers && numbers.length > 0 && <Pager {...pagedNumbers.pager} />}
        </Card>
    );
}

const listText = (v?: string[]) => (v ?? []).join(", ");
const toList = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20);

function AnalysisStep({ row, upAnalysis, flush }: { row: Row; upAnalysis: (p: Partial<AgentAnalysis>) => void; flush: () => Promise<boolean> }) {
    const a = row.analysis;
    const [rev, setRev] = useState(0); // remounts the editors after a preset is applied
    const [advanced, setAdvanced] = useState(false);
    const plan = useVoicePlan();
    const ownStages = plan?.limits.customAnalysis ?? true;
    const webhooks = plan?.limits.integrations ?? true;
    const openCustom = () => (ownStages ? setCustomOpen(true) : toast("Your own stages are on the Growth plan", { description: "Pick one of the ready-made presets, or upgrade in Billing.", tone: "info" }));
    const current = presetById(a.preset_id);
    const [details, setDetails] = useState<string | null>(null);
    const [customOpen, setCustomOpen] = useState(false);
    const edit = (p: Partial<AgentAnalysis>) => upAnalysis({ ...p, preset_id: null });
    const [emails, setEmails] = useState((a.alert_emails ?? []).join(", "));
    const alertStatuses = a.alert_statuses ?? [];
    const apply = (id: string) => {
        upAnalysis(presetAnalysis(id, a));
        setRev((r) => r + 1);
        toast("Preset applied", { description: `${presetById(id)?.name}: labels, statuses and AI instructions are set. You can still edit them below.` });
    };
    return (
        <div className="space-y-5">
            <Card
                title="1 · Pick what kind of calls this agent makes"
                description="After every call our AI listens to the transcript and decides what happened: the sentiment, the lead stage (e.g. Site Visit Booked, Callback, Not Interested) and a short note. A preset is a ready-made set of those stages and instructions for your kind of business. Click a card to see exactly what it does, then press “Use”. Every preset already handles voicemail, AI call screeners, gatekeepers, no-answer, wrong numbers and do-not-call."
                icon={Brain}
                accent={ACCENT}
            >
                <div className="mb-4">
                    <AskAiAnalysis
                        agentId={row.id}
                        flush={flush}
                        onResult={(v) => {
                            upAnalysis(customAnalysis(v, a));
                            setRev((r) => r + 1);
                        }}
                    />
                </div>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {ANALYSIS_PRESETS.map((p) => (
                        <ChoiceCard key={p.id} accent={p.color} selected={a.preset_id === p.id} onClick={() => setDetails(p.id)}>
                            <div className="flex items-start justify-between gap-2">
                                <p className="text-[13.5px] font-semibold text-fg">{p.name}</p>
                                {a.preset_id === p.id ? <Badge tone="green">In use</Badge> : <span className="text-[11px] font-semibold text-violet2">Details →</span>}
                            </div>
                            <p className="mt-1 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>{p.description}</p>
                            <div className="mt-2 flex flex-wrap gap-1">
                                {p.analysis.lead_statuses.slice(0, 6).map((x) => (
                                    <span key={x} className="rounded-md bg-tint/[0.06] px-1.5 py-0.5 text-[10.5px]" style={{ color: "var(--text-2)" }}>{x}</span>
                                ))}
                                {p.analysis.lead_statuses.length > 6 && <span className="text-[10.5px]" style={{ color: "var(--text-3)" }}>+{p.analysis.lead_statuses.length - 6}</span>}
                            </div>
                            <div className="mt-3 flex gap-2" onClick={(e) => e.stopPropagation()}>
                                <Button size="sm" variant="ghost" className="flex-1" onClick={() => setDetails(p.id)}>
                                    See details
                                </Button>
                                <Button size="sm" variant={a.preset_id === p.id ? "secondary" : "primary"} className="flex-1" onClick={() => apply(p.id)}>
                                    {a.preset_id === p.id ? "In use" : "Use"}
                                </Button>
                            </div>
                        </ChoiceCard>
                    ))}
                    <ChoiceCard accent="#F59E0B" selected={!a.preset_id} onClick={openCustom}>
                        <div className="flex items-start justify-between gap-2">
                            <p className="text-[13.5px] font-semibold text-fg">Build your own</p>
                            {!ownStages ? <Badge tone="amber">Growth plan</Badge> : !a.preset_id && <Badge tone="amber">In use</Badge>}
                        </div>
                        <p className="mt-1 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                            Your business doesn&apos;t fit a preset? Describe your calls and type your own lead stages. We write the AI instructions for you.
                        </p>
                        <div className="mt-3">
                            <Button size="sm" variant="secondary" className="w-full" icon={Plus} disabled={!ownStages} onClick={(e) => (e.stopPropagation(), openCustom())}>
                                Customise
                            </Button>
                        </div>
                    </ChoiceCard>
                </div>
                <PresetDetailsModal preset={details ? presetById(details) ?? null : null} open={!!details} onClose={() => setDetails(null)} onUse={apply} inUse={!!details && a.preset_id === details} />
                <CustomPresetModal
                    open={customOpen}
                    onClose={() => setCustomOpen(false)}
                    initialStatuses={a.lead_statuses ?? []}
                    onCreate={(v) => {
                        upAnalysis(customAnalysis(v, a));
                        setRev((r) => r + 1);
                        toast("Your setup is ready", { description: `${v.statuses.length} stages + voicemail, no-answer, gatekeeper, wrong number and DND.` });
                    }}
                />
                <p className="mt-3 text-[12px]" style={{ color: "var(--text-3)" }}>
                    {current ? <>Using <b className="text-fg">{current.name}</b>.</> : <>Custom setup (edited by you). Click a preset to start over from it.</>}
                </p>
            </Card>

            <div className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" key={rev}>
                <Card title="2 · Review (optional)" description="Saved on this agent; the call analysis uses exactly these values for every call this agent makes." icon={Settings2} accent={ACCENT}>
                    {!ownStages && <div className="mb-3"><PlanLock>Editing the stages and instructions is on the Growth plan.</PlanLock></div>}
                    <fieldset disabled={!ownStages} className="min-w-0 disabled:opacity-60">
                        <AnalysisEditor a={a} edit={edit} advanced={advanced} setAdvanced={setAdvanced} />
                    </fieldset>
                </Card>
                <Card title="3 · Alerts and integrations (optional)" description="Who hears about good calls, and where results are sent." icon={Sparkles} accent="#F59E0B">
                    <div className="space-y-4">
                        {!ownStages && <PlanLock>Hot-lead e-mail alerts and webhooks are on the Growth plan.</PlanLock>}
                        <fieldset disabled={!ownStages} className="glass-inset space-y-3 rounded-xl p-3.5 disabled:opacity-60">
                            <p className="text-[13px] font-semibold text-fg">E-mail alerts</p>
                            <Field label="Send to" hint="Comma-separated. The person responsible gets an e-mail with the lead, the stage, the AI note and the next step right after the call is analysed.">
                                <Input
                                    value={emails}
                                    placeholder="owner@company.com, sales@company.com"
                                    onChange={(e) => setEmails(e.target.value)}
                                    onBlur={() => upAnalysis({ alert_emails: emails.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean) })}
                                />
                            </Field>
                            <div>
                                <p className="mb-1.5 text-[12px] font-medium text-fg-2">E-mail me when the lead stage is</p>
                                <div className="flex flex-wrap gap-1.5">
                                    {(a.lead_statuses ?? []).map((st) => {
                                        const on = alertStatuses.includes(st);
                                        return (
                                            <button
                                                key={st}
                                                type="button"
                                                onClick={() => upAnalysis({ alert_statuses: on ? alertStatuses.filter((x) => x !== st) : [...alertStatuses, st] })}
                                                className="flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-medium transition-colors"
                                                style={on ? { background: "rgba(52,211,153,0.16)", color: "rgb(var(--success))", border: "1px solid rgba(52,211,153,0.45)" } : { background: "rgb(var(--tint) / 0.04)", color: "var(--text-2)", border: "1px solid var(--line)" }}
                                            >
                                                {on && <Check size={12} />}
                                                {st}
                                            </button>
                                        );
                                    })}
                                </div>
                                <p className="mt-1.5 text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                    {alertStatuses.length ? `E-mails for: ${alertStatuses.join(", ")}.` : "None picked: every positive call is e-mailed."}
                                    {!(a.alert_emails ?? []).length && " Add at least one address above to turn alerts on."}
                                </p>
                            </div>
                        </fieldset>
                        <NotPickedSection a={a} upAnalysis={upAnalysis} />
                        <Callout tone="slate">
                            Each analysed call gets: <b>sentiment</b>, <b>lead status</b>, a <b>5–6 line note</b>, next action, interest score, voicemail / AI-screener / gatekeeper flags. A real conversation (picked up by the lead and longer than your set time) marks the lead as <b>contacted</b>, so it is never called again.
                        </Callout>
                    </div>
                </Card>
            </div>
        </div>
    );
}

/** Which answered calls are NOT a picked-up call: those leads are not marked contacted and stay in the queue. */
function NotPickedSection({ a, upAnalysis }: { a: AgentAnalysis; upAnalysis: (p: Partial<AgentAnalysis>) => void }) {
    const picked = a.not_picked_labels ?? DEFAULT_NOT_PICKED;
    return (
        <div className="glass-inset rounded-xl p-3.5">
            <p className="text-[13px] font-semibold text-fg">Calls that don&apos;t count as picked up</p>
            <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                When the AI finds one of these answered the call, it is not counted as connected, the lead is not marked as contacted, and the lead stays in the queue for its next call.
            </p>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                {NOT_PICKED_OPTIONS.map((o) => (
                    <Checkbox
                        key={o.key}
                        checked={picked.includes(o.key)}
                        onChange={(v) => upAnalysis({ not_picked_labels: v ? [...picked.filter((x) => x !== o.key), o.key] : picked.filter((x) => x !== o.key) })}
                        label={o.label}
                        description={o.hint}
                    />
                ))}
            </div>
            {picked.length < 3 && (
                <p className="mt-2.5 text-[11.5px]" style={{ color: "rgb(var(--warning))" }}>
                    Unticked types count as a real conversation when they last longer than your set time, and that lead is not called again.
                </p>
            )}
        </div>
    );
}

function AnalysisEditor({ a, edit, advanced, setAdvanced }: { a: AgentAnalysis; edit: (p: Partial<AgentAnalysis>) => void; advanced: boolean; setAdvanced: (v: boolean) => void }) {
    const [draft, setDraft] = useState({ s: listText(a.sentiment_labels), st: listText(a.lead_statuses), p: listText(a.positive_labels) });
    const commit = (k: "s" | "st" | "p", key: "sentiment_labels" | "lead_statuses" | "positive_labels", prev?: string[]) => {
        if (draft[k] !== listText(prev)) edit({ [key]: toList(draft[k]) });
    };
    return (
        <div className="space-y-4">
            <Field label="Lead statuses" hint="What the AI can set on the lead (your CRM stages). Keep Voicemail / No Answer / DND / Gatekeeper.">
                <Input value={draft.st} onChange={(e) => setDraft((d) => ({ ...d, st: e.target.value }))} onBlur={() => commit("st", "lead_statuses", a.lead_statuses)} />
            </Field>
            <Field label="Sentiment labels" hint="Keep voicemail, gatekeeper, ai_screener, no_answer, dnd and neutral: they decide which calls count as picked up and drive the stop rules.">
                <Input value={draft.s} onChange={(e) => setDraft((d) => ({ ...d, s: e.target.value }))} onBlur={() => commit("s", "sentiment_labels", a.sentiment_labels)} />
            </Field>
            <Field label="Which sentiments count as positive" hint="Positive calls trigger your alert webhook and can stop further calls.">
                <Input value={draft.p} onChange={(e) => setDraft((d) => ({ ...d, p: e.target.value }))} onBlur={() => commit("p", "positive_labels", a.positive_labels)} />
            </Field>
            <Field label="Calls shorter than this are not analysed by AI" hint="Seconds. Very short calls are saved as no-answer / hang-up without an AI call.">
                <Slider value={a.short_call_seconds ?? 10} min={0} max={60} onChange={(v) => edit({ short_call_seconds: v })} format={(v) => `${v}s`} />
            </Field>
            <ToggleRow title="Show the AI instructions" description="The exact prompt the sentiment workflow sends with every transcript. Edit only if you want different rules." checked={advanced} onChange={setAdvanced} />
            {advanced && (
                <Textarea
                    rows={16}
                    defaultValue={a.analysis_prompt ?? ""}
                    placeholder="Empty = ScalePods' built-in instructions."
                    onBlur={(e) => e.target.value !== (a.analysis_prompt ?? "") && edit({ analysis_prompt: e.target.value.trim() || null })}
                />
            )}
        </div>
    );
}

function DeployStep({ row, setRow, flush, onChanged, up, onFinish }: { row: Row; setRow: (f: (r: Row) => Row) => void; flush: () => Promise<boolean>; onChanged: () => void; up: (p: Partial<AgentConfig>) => void; onFinish: () => void }) {
    const [, patchFlags] = useSetupFlags();
    const { stack } = useVoiceApi();
    const dialnexa = stack === "dialnexa";
    const provider = STACKS[stack].voice;
    const c = row.config;
    const [deploying, setDeploying] = useState(false);
    const [calling, setCalling] = useState(false);
    const [to, setTo] = useState("");
    const [lastCall, setLastCall] = useState<string | null>(null);
    const plan = useVoicePlan(lastCall);
    const testsLeft = plan && plan.limits.testCalls >= 0 ? Math.max(0, plan.limits.testCalls - plan.usage.testCalls) : null;
    const needed = leadVariables(row.variables);
    const vars = { ...Object.fromEntries(needed.map((k) => [k, ""])), ...c.testVariables };

    const checks: { ok: boolean; t: string; optional?: boolean }[] = [
        { ok: !!(row.name.trim() && c.personaName.trim() && c.businessName.trim() && (c.direction === "inbound" || c.firstMessage.trim())), t: "Basics: names + first message" },
        { ok: dialnexa || !!c.voice?.voiceId, t: dialnexa ? `Voice: ${c.dialnexa?.voiceName || "Dialnexa default"}` : `Voice: ${c.voice?.name ?? "—"} (${c.voice?.provider ?? ""})` },
        { ok: c.direction === "inbound" || c.systemPrompt.trim().length >= 40, t: c.direction === "both" ? "Outbound and inbound scripts written" : "System prompt written" },
        { ok: !!row.phone_number_id, t: stack === "maqsam_vapi" ? "Phone number: we attach your Maqsam number later" : "Phone number chosen", optional: stack === "maqsam_vapi" },
        { ok: !!(row.analysis.sentiment_labels?.length && row.analysis.lead_statuses?.length), t: "Call analysis configured" },
        { ok: (row.kb?.ready ?? 0) > 0, t: `Knowledge base: ${row.kb?.ready ?? 0} source${row.kb?.ready === 1 ? "" : "s"} ready` },
    ];
    const ready = checks.filter((x) => !x.optional).every((x) => x.ok);

    const deploy = async () => {
        setDeploying(true);
        try {
            await flush();
            const r = await agentApi.deploy(row.id);
            setRow((x) => ({ ...x, vapi_assistant_id: r.assistantId, deployed_at: r.agent.deployed_at, status: "live", last_error: null }));
            onChanged();
            toast(row.vapi_assistant_id ? `Agent updated in ${provider}` : `Agent created in ${provider}`, {
                description: `Number attached${r.knowledgeBase ? ", knowledge base connected" : ""}${r.sentimentWebhook ? ", call analysis connected" : ""}.`,
            });
            if (r.numberNote) toast("Number not fully linked in Dialnexa", { description: r.numberNote, tone: "error" });
            if (r.webhookNote) toast("Call analysis is not connected", { description: `Calls will not get a transcript or sentiment until it is: ${r.webhookNote}.`, tone: "error" });
        } catch (e) {
            toast("Deploy failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setDeploying(false);
        }
    };
    const call = async () => {
        setCalling(true);
        try {
            const r = await agentApi.testCall(row.id, to, vars);
            setLastCall(r.id);
            patchFlags({ testCallPlaced: true });
            toast("Calling you now…", { description: "Pick up — after the call, open Call logs for the recording, sentiment and note." });
        } catch (e) {
            toast("Call failed", { description: (e as Error).message, tone: "error" });
        } finally {
            setCalling(false);
        }
    };

    return (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
            <Card title={`Deploy to ${provider}`} description={`Creates (or updates) the agent in your ${provider} account with everything above.`} icon={Rocket} accent={ACCENT}>
                <div className="space-y-2">
                    {checks.map((x) => (
                        <div key={x.t} className="flex items-center gap-2.5 text-[13px]">
                            {x.ok ? <CheckCircle2 size={16} color="#10B981" /> : x.optional ? <Timer size={16} color="rgb(var(--warning))" /> : <XCircle size={16} color="#EF4444" />}
                            <span style={{ color: x.ok ? "var(--text-1)" : "var(--text-3)" }}>{x.t}</span>
                        </div>
                    ))}
                </div>
                {row.last_error && (
                    <Callout tone="red" title="Last deploy failed">
                        {row.last_error}
                    </Callout>
                )}
                <div className="mt-5 flex flex-wrap gap-2">
                    <Button variant="success" icon={Rocket} disabled={!ready} loading={deploying} onClick={deploy}>
                        {row.vapi_assistant_id ? `Update in ${provider}` : `Deploy to ${provider}`}
                    </Button>
                    {row.vapi_assistant_id && (
                        <Button variant="ghost" icon={ExternalLink} onClick={() => window.open(dialnexa ? "https://app.dialnexa.com" : `https://dashboard.vapi.ai/assistants/${row.vapi_assistant_id}`, "_blank", "noopener")}>
                            Open in {provider}
                        </Button>
                    )}
                </div>
                {row.vapi_assistant_id && <p className="sp-hint mt-2">Changed something later? Edit any step, then press “Update in {provider}”.</p>}
            </Card>

            {dialnexa ? <DialnexaCost agentId={row.id} /> : <AgentCost agentId={row.id} stack={stack} />}
            {stack === "maqsam_vapi" && (
                <div className="lg:col-span-2">
                    <MaqsamRates title="Maqsam calling rates" compact />
                </div>
            )}

            <Card title="Test call" description="Your phone rings from the agent's number — exactly like a campaign call." icon={PhoneCall} accent={ACCENT}>
                {!row.vapi_assistant_id ? (
                    <Callout tone="slate">Deploy first, then test.</Callout>
                ) : stack === "maqsam_vapi" && !row.phone_number_id ? (
                    <div className="space-y-3">
                        <Callout tone="blue">Your Maqsam number is not connected yet, so a phone test call is not possible. Only the number is pending: the agent itself is ready. Test it now in your browser. When we connect your number it is attached to this agent automatically and “Call me” appears here.</Callout>
                        <a href={`https://dashboard.vapi.ai/assistants/${row.vapi_assistant_id}`} target="_blank" rel="noopener noreferrer">
                            <Button className="w-full" variant="primary" icon={PhoneCall}>Test the agent in your browser (Vapi)</Button>
                        </a>
                        <p className="sp-hint">Opens your Vapi dashboard on this agent. Press “Talk to assistant” there and speak with it.</p>
                        <Button className="w-full" variant="success" icon={Check} onClick={onFinish}>
                            Finish setup: back to my agents
                        </Button>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {needed.length > 0 && (
                            <div className="space-y-2">
                                <p className="text-[11.5px] font-medium " style={{ color: "var(--text-3)" }}>
                                    Values for this test (from your prompt)
                                </p>
                                {needed.map((k) => (
                                    <Field key={k} label={`{{${k}}}`} hint={LEAD_VARIABLES.find((v) => v.key === k)?.label}>
                                        <Input value={vars[k] ?? ""} placeholder={LEAD_VARIABLES.find((v) => v.key === k)?.sample ?? ""} onChange={(e) => up({ testVariables: { ...vars, [k]: e.target.value } })} />
                                    </Field>
                                ))}
                            </div>
                        )}
                        <Field label="Your phone (with country code)">
                            <Input mono value={to} placeholder="+919876543210" onChange={(e) => setTo(e.target.value)} />
                        </Field>
                        <Button className="w-full" variant="primary" icon={PhoneCall} loading={calling} disabled={testsLeft === 0 || !to || needed.some((k) => !String(vars[k] ?? "").trim())} onClick={call}>
                            Call me
                        </Button>
                        {lastCall && (
                            <div className="space-y-3 rounded-xl p-4" style={{ background: "rgba(52,211,153,0.08)", border: "1px solid rgba(52,211,153,0.35)" }}>
                                <p className="flex items-center gap-2 text-[13.5px] font-semibold text-success">
                                    <CheckCircle2 size={16} /> Test call placed
                                </p>
                                <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                                    After you hang up, the recording, sentiment and note appear in{" "}
                                    <a className="font-semibold text-fg underline" href="/dashboard/voice/logs?source=test">
                                        Call logs
                                    </a>{" "}
                                    (about a minute). Happy with it?
                                </p>
                                <Button className="w-full" variant="success" icon={Check} onClick={onFinish}>
                                    Finish setup: back to my agents
                                </Button>
                            </div>
                        )}
                        {testsLeft === 0 ? (
                            <PlanLock>You have used all {plan!.limits.testCalls} test calls on the {plan!.limits.name} plan.</PlanLock>
                        ) : (
                            testsLeft !== null && <p className="sp-hint">{testsLeft} of {plan!.limits.testCalls} test calls left on the {plan!.limits.name} plan.</p>
                        )}
                        <p className="sp-hint">{stack === "twilio_vapi" ? "Twilio trial accounts can only call numbers verified in Twilio. " : ""}Ring timeout: {row.ring_timeout_seconds}s.</p>
                    </div>
                )}
            </Card>
            <div className="lg:col-span-2">
                <Callout tone="blue" icon={Bot}>
                    Next: <b>Voice → Campaigns → New campaign</b>, pick this agent, set the call schedule and upload leads. The CSV columns are mapped onto this agent&apos;s variables
                    {needed.length ? `: ${needed.map((v) => `{{${v}}}`).join(", ")}` : ""}.
                </Callout>
            </div>
        </div>
    );
}
