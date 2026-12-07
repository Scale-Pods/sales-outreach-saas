"use client";

import { Fragment, useState } from "react";
import type { ReactNode } from "react";
import { Check, CheckCircle2, FileText, MessageSquare, Mic, Plus, ShieldCheck, Sparkles, Voicemail, X } from "lucide-react";
import { Badge, Button, Field, Input, Modal, Tabs, Textarea, cx } from "@/components/saas/ui";
import { ALWAYS_HANDLED, presetById } from "@/lib/voice/agents/analysis-presets";
import type { AgentTemplate, AnalysisPreset } from "@/lib/voice/agents/analysis-presets";

/** {{variable}} → highlighted chip */
function withVars(text: string): ReactNode[] {
    return text.split(/(\{\{\s*[\w.]+\s*\}\})/g).map((part, i) =>
        /^\{\{/.test(part) ? (
            <span key={i} className="mx-0.5 rounded-md px-1.5 py-0.5 font-mono text-[11.5px]" style={{ background: "rgba(167,139,250,0.16)", color: "#DDD6FE" }}>
                {part.replace(/\s/g, "")}
            </span>
        ) : (
            <Fragment key={i}>{part}</Fragment>
        ),
    );
}

/** Renders an agent script / AI instructions (markdown-style headings, numbered and bullet lists) as readable sections. */
export function ScriptView({ text }: { text: string }) {
    const lines = (text || "").split("\n");
    const out: ReactNode[] = [];
    let list: { ordered: boolean; items: string[] } | null = null;
    const flush = () => {
        if (!list) return;
        const L = list;
        out.push(
            L.ordered ? (
                <ol key={out.length} className="my-2 list-decimal space-y-1.5 pl-5 marker:text-white/40">
                    {L.items.map((t, i) => <li key={i}>{withVars(t)}</li>)}
                </ol>
            ) : (
                <ul key={out.length} className="my-2 list-disc space-y-1.5 pl-5 marker:text-[#A78BFA]">
                    {L.items.map((t, i) => <li key={i}>{withVars(t)}</li>)}
                </ul>
            ),
        );
        list = null;
    };
    for (const raw of lines) {
        const line = raw.trimEnd();
        const h = line.match(/^#{1,3}\s+(.*)$/) || line.match(/^(STEP \d+\s*[—-].*|[A-Z][A-Z /&-]{3,}:?)$/);
        const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
        const ul = line.match(/^\s*[-•*]\s+(.*)$/);
        if (h) {
            flush();
            out.push(
                <h4 key={out.length} className="mb-1 mt-5 flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.06em] text-[#C4B5FD] first:mt-0">
                    <span className="h-3.5 w-1 rounded-full bg-[#8B5CF6]" />
                    {h[1]}
                </h4>,
            );
        } else if (ol || ul) {
            const ordered = !!ol;
            if (!list || list.ordered !== ordered) {
                flush();
                list = { ordered, items: [] };
            }
            list.items.push((ol ?? ul)![1]);
        } else if (!line.trim()) {
            flush();
        } else {
            flush();
            out.push(<p key={out.length} className="my-1.5">{withVars(line)}</p>);
        }
    }
    flush();
    return <div className="text-[13px] leading-relaxed text-white/80">{out}</div>;
}

/** Full preview of an agent template: script, messages, voice and the call analysis it comes with. */
export function TemplatePreviewModal({ template, open, onClose, onUse, busy }: { template: AgentTemplate | null; open: boolean; onClose: () => void; onUse: (id: string) => void; busy?: boolean }) {
    const [tab, setTab] = useState<"script" | "messages" | "analysis">("script");
    if (!template) return null;
    const t = template;
    const preset = presetById(t.analysisPreset);
    const fill = (s: string) => s.replace(/\{\{\s*agent_name\s*\}\}/g, t.config.personaName ?? "Sarah").replace(/\{\{\s*business_name\s*\}\}/g, "your company");
    return (
        <Modal
            open={open}
            onClose={onClose}
            width={880}
            title={
                <span className="flex items-center gap-2">
                    {t.name} <Badge tone="slate">{t.category}</Badge>
                </span>
            }
            description={t.description}
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        Close
                    </Button>
                    <Button variant="primary" icon={Sparkles} loading={busy} onClick={() => onUse(t.id)}>
                        Use this template
                    </Button>
                </>
            }
        >
            <div className="mb-4 grid gap-2 sm:grid-cols-4">
                {[
                    ["Agent", t.config.personaName ?? "—", Mic],
                    ["Voice", `${t.config.voice?.name ?? "—"}${t.config.voice?.accent ? ` · ${t.config.voice.accent}` : ""}`, Mic],
                    ["Direction", t.config.direction ?? "outbound", MessageSquare],
                    ["Call analysis", preset?.name ?? "—", ShieldCheck],
                ].map(([k, v, I]) => {
                    const Icon = I as typeof Mic;
                    return (
                        <div key={k as string} className="glass-inset rounded-xl px-3 py-2.5">
                            <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-white/40">
                                <Icon size={11} /> {k as string}
                            </p>
                            <p className="mt-0.5 truncate text-[12.5px] capitalize text-white">{v as string}</p>
                        </div>
                    );
                })}
            </div>
            <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                    { value: "script", label: "Call script", icon: FileText },
                    { value: "messages", label: "First message & voicemail", icon: MessageSquare },
                    { value: "analysis", label: "Lead stages", icon: ShieldCheck },
                ]}
            />
            <div className="glass-inset mt-3 max-h-[52vh] overflow-y-auto rounded-xl p-5">
                {tab === "script" && <ScriptView text={t.config.systemPrompt ?? ""} />}
                {tab === "messages" && (
                    <div className="space-y-4">
                        <div>
                            <p className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-white/60">
                                <MessageSquare size={13} /> First thing the agent says
                            </p>
                            <p className="rounded-xl rounded-tl-sm px-4 py-3 text-[13.5px] leading-relaxed text-white" style={{ background: "rgba(139,92,246,0.12)", border: "1px solid rgba(139,92,246,0.25)" }}>
                                “{withVars(fill(t.config.firstMessage ?? ""))}”
                            </p>
                        </div>
                        <div>
                            <p className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-white/60">
                                <Voicemail size={13} /> Voicemail message
                            </p>
                            <p className="rounded-xl px-4 py-3 text-[13px] leading-relaxed text-white/85" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid var(--line)" }}>
                                {t.config.voicemailMessage ? withVars(fill(t.config.voicemailMessage)) : "Hangs up on voicemail (no message)."}
                            </p>
                        </div>
                    </div>
                )}
                {tab === "analysis" && preset && <PresetBody preset={preset} compact />}
            </div>
        </Modal>
    );
}

function PresetBody({ preset, compact }: { preset: AnalysisPreset; compact?: boolean }) {
    const [showPrompt, setShowPrompt] = useState(false);
    const a = preset.analysis;
    const positiveStatuses = a.lead_statuses.slice(0, 2);
    const noContact = ["Wrong Number", "DND", "Gatekeeper", "Voicemail", "No Answer"];
    return (
        <div className="space-y-5">
            <div>
                <p className="mb-2 text-[12.5px] font-semibold text-white">Lead stages the AI can set after each call</p>
                <div className="flex flex-wrap gap-1.5">
                    {a.lead_statuses.map((s) => {
                        const nc = noContact.includes(s);
                        const pos = positiveStatuses.includes(s);
                        return (
                            <span
                                key={s}
                                className="rounded-lg px-2.5 py-1 text-[12px] font-medium"
                                style={pos ? { background: "rgba(52,211,153,0.14)", color: "#6EE7B7", border: "1px solid rgba(52,211,153,0.35)" } : nc ? { background: "rgba(255,255,255,0.04)", color: "var(--text-3)", border: "1px solid var(--line)" } : { background: "rgba(96,165,250,0.12)", color: "#BFDBFE", border: "1px solid rgba(96,165,250,0.3)" }}
                            >
                                {s}
                            </span>
                        );
                    })}
                </div>
                <p className="mt-2 text-[11.5px] text-white/40">Green = best outcomes · blue = your sales stages · grey = no-contact stages (handled automatically)</p>
            </div>
            <div>
                <p className="mb-2 text-[12.5px] font-semibold text-white">Sentiment the AI gives each call</p>
                <div className="flex flex-wrap gap-1.5">
                    {a.sentiment_labels.map((s) => (
                        <span key={s} className="flex items-center gap-1 rounded-lg px-2 py-1 font-mono text-[11.5px]" style={{ background: a.positive_labels.includes(s) ? "rgba(52,211,153,0.14)" : "rgba(255,255,255,0.05)", color: a.positive_labels.includes(s) ? "#6EE7B7" : "var(--text-2)" }}>
                            {a.positive_labels.includes(s) && <Check size={11} />}
                            {s}
                        </span>
                    ))}
                </div>
                <p className="mt-2 text-[11.5px] text-white/40">✓ = counts as a positive call (alerts, stop further calls, positive count on the dashboard).</p>
            </div>
            {!compact && (
                <div>
                    <p className="mb-2 text-[12.5px] font-semibold text-white">Handled the same way in every preset</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {ALWAYS_HANDLED.map((x) => (
                            <div key={x.label} className="glass-inset flex gap-2.5 rounded-xl px-3 py-2.5">
                                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#34D399]" />
                                <div>
                                    <p className="text-[12.5px] font-semibold text-white">{x.label}</p>
                                    <p className="text-[11.5px] leading-relaxed text-white/50">{x.text}</p>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
            <div>
                <button type="button" onClick={() => setShowPrompt((v) => !v)} className="text-[12.5px] font-semibold text-[#C4B5FD] hover:underline">
                    {showPrompt ? "Hide" : "Show"} the full AI instructions
                </button>
                {showPrompt && (
                    <div className="glass-inset mt-2 max-h-80 overflow-y-auto rounded-xl p-4">
                        <ScriptView text={a.analysis_prompt ?? ""} />
                    </div>
                )}
            </div>
        </div>
    );
}

/** Everything a preset does, before applying it. */
export function PresetDetailsModal({ preset, open, onClose, onUse, inUse }: { preset: AnalysisPreset | null; open: boolean; onClose: () => void; onUse: (id: string) => void; inUse: boolean }) {
    if (!preset) return null;
    return (
        <Modal
            open={open}
            onClose={onClose}
            width={820}
            title={preset.name}
            description={preset.description}
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        Close
                    </Button>
                    <Button variant={inUse ? "secondary" : "primary"} icon={Check} onClick={() => (onUse(preset.id), onClose())}>
                        {inUse ? "In use — apply again" : "Use this preset"}
                    </Button>
                </>
            }
        >
            <div className="max-h-[62vh] overflow-y-auto pr-1">
                <PresetBody preset={preset} />
            </div>
        </Modal>
    );
}

/** “Build your own”: purpose + the user's own stages → complete analysis setup. */
export function CustomPresetModal({ open, onClose, onCreate, initialStatuses = [] }: { open: boolean; onClose: () => void; onCreate: (v: { purpose: string; statuses: string[]; positiveStatuses: string[] }) => void; initialStatuses?: string[] }) {
    const NC = ["Wrong Number", "DND", "Gatekeeper", "Voicemail", "No Answer"];
    const [purpose, setPurpose] = useState("");
    const [statuses, setStatuses] = useState<string[]>(initialStatuses.filter((s) => !NC.includes(s)).length ? initialStatuses.filter((s) => !NC.includes(s)) : ["Qualified", "Interested", "Callback", "Not Interested"]);
    const [positive, setPositive] = useState<string[]>([]);
    const [draft, setDraft] = useState("");
    const add = () => {
        const v = draft.trim();
        if (v && !statuses.includes(v) && !NC.includes(v)) setStatuses([...statuses, v]);
        setDraft("");
    };
    return (
        <Modal
            open={open}
            onClose={onClose}
            width={680}
            title="Build your own call analysis"
            description="Describe the calls and list your own lead stages. We write the AI instructions with the same tested structure as the presets, including voicemail, screeners, gatekeepers, wrong numbers and do-not-call."
            footer={
                <>
                    <Button variant="ghost" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button variant="primary" icon={Sparkles} disabled={statuses.length < 2} onClick={() => (onCreate({ purpose, statuses, positiveStatuses: positive }), onClose())}>
                        Create my setup
                    </Button>
                </>
            }
        >
            <div className="space-y-5">
                <Field label="What are these calls for?" hint="One or two sentences, e.g. “We call people who downloaded our brochure to book a free solar site survey.”">
                    <Textarea rows={3} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="We call … to …" />
                </Field>
                <Field label="Your lead stages" hint="What the AI may set on the lead after a real conversation. Voicemail / No Answer / Gatekeeper / Wrong Number / DND are added for you.">
                    <div className="flex flex-wrap gap-1.5">
                        {statuses.map((s) => (
                            <span key={s} className="flex items-center gap-1 rounded-lg py-1 pl-2.5 pr-1 text-[12px] text-white" style={{ background: "rgba(96,165,250,0.12)", border: "1px solid rgba(96,165,250,0.3)" }}>
                                {s}
                                <button type="button" aria-label={`Remove ${s}`} onClick={() => (setStatuses(statuses.filter((x) => x !== s)), setPositive(positive.filter((x) => x !== s)))} className="rounded p-0.5 text-white/50 hover:bg-white/10 hover:text-white">
                                    <X size={12} />
                                </button>
                            </span>
                        ))}
                    </div>
                    <div className="mt-2 flex gap-2">
                        <Input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} placeholder="Add a stage, e.g. Survey Booked" />
                        <Button variant="secondary" icon={Plus} onClick={add}>
                            Add
                        </Button>
                    </div>
                </Field>
                <Field label="Which stages are a win?" hint="Used for positive alerts, e-mails and the positive count.">
                    <div className="flex flex-wrap gap-1.5">
                        {statuses.map((s) => {
                            const on = positive.includes(s);
                            return (
                                <button key={s} type="button" onClick={() => setPositive(on ? positive.filter((x) => x !== s) : [...positive, s])} className={cx("flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-medium transition-colors")} style={on ? { background: "rgba(52,211,153,0.16)", color: "#6EE7B7", border: "1px solid rgba(52,211,153,0.45)" } : { background: "rgba(255,255,255,0.04)", color: "var(--text-2)", border: "1px solid var(--line)" }}>
                                    {on && <Check size={12} />}
                                    {s}
                                </button>
                            );
                        })}
                    </div>
                </Field>
            </div>
        </Modal>
    );
}
