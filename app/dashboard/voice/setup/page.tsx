"use client";

import { Pager, usePaged } from "@/components/ui/pager";

import { confirmDialog } from "@/components/platform/dialogs";
import { useEffect, useState, useRef } from "react";
import { Bot, Copy, ExternalLink, LayoutTemplate, ListChecks, Lock, Phone, PhoneCall, Plus, Rocket, Sparkles, Trash2, Waves, Wand2 } from "lucide-react";
import { Badge, Button, ChoiceCard, Page, PageHeader, ProviderTile, StatCard, Tabs, toast } from "@/components/saas/ui";
import { AgentWizard } from "@/components/voice/studio/agent-wizard";
import { VapiSetup } from "@/components/voice/studio/vapi-setup";
import { VapiNumbersPanel } from "@/components/voice/studio/twilio-flow";
import { useVoiceApi } from "@/lib/voice/vapi/client";
import type { VoiceAgent } from "@/lib/voice/agents/templates";
import { TEMPLATES } from "@/lib/voice/agents/agent";
import { extractVariables } from "@/lib/voice/agents/agent";
import { presetById } from "@/lib/voice/agents/analysis-presets";
import type { AgentRow } from "@/lib/voice/agents/agent";
import { agentApi, useAgents } from "@/lib/voice/agents/client";
import { TemplatePreviewModal } from "@/components/voice/studio/preset-details";
import { PlanLock } from "@/components/voice/studio/plan-lock";
import { useVoicePlan } from "@/lib/platform/use-voice-plan";
import { PLAN_LIMITS, templateAllowed, templateTier } from "@/lib/platform/plan-limits";

const ACCENT = "#8B5CF6";
type TabKey = "setup" | "agents" | "templates" | "numbers";
const TAB_KEYS: TabKey[] = ["setup", "agents", "templates", "numbers"];

/** The number / setup panels only need id, name and the Vapi assistant id. */
const asLegacy = (rows: AgentRow[]) => rows.map((r) => ({ id: r.id, name: r.name, externalId: r.vapi_assistant_id ?? undefined }) as unknown as VoiceAgent);

export default function VoiceStudioPage() {
    const api = useVoiceApi();
    const { agents, error, reload } = useAgents();
    const [tab, setTab] = useState<TabKey>("agents");
    const [editing, setEditing] = useState<AgentRow | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const { rows: shownAgents, pager: agentPager } = usePaged(agents ?? [], 9);
    const plan = useVoicePlan(agents?.length);
    const full = !!plan && plan.limits.agents >= 0 && (agents?.length ?? 0) >= plan.limits.agents;

    // pick the tab once the workspace's saved keys are known (not before — that would always say "not connected")
    useEffect(() => {
        if (!api.credsLoaded) return;
        const h = window.location.hash.replace("#", "") as TabKey;
        if (TAB_KEYS.includes(h)) setTab(h);
        else if (!api.vapiConnected) setTab("setup");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [api.credsLoaded]);
    // the setup guide switches tabs by changing the hash
    useEffect(() => {
        const onHash = () => {
            const h = window.location.hash.replace("#", "") as TabKey;
            if (TAB_KEYS.includes(h)) setTab(h);
        };
        window.addEventListener("hashchange", onHash);
        return () => window.removeEventListener("hashchange", onHash);
    }, []);
    const go = (t: TabKey) => {
        setTab(t);
        history.replaceState(null, "", `#${t}`);
    };

    const create = async (templateId?: string) => {
        setBusy(templateId ?? "new");
        try {
            const r = await agentApi.create({ templateId });
            setEditing(r.agent);
            reload();
        } catch (e) {
            toast("Could not create the agent", { description: (e as Error).message, tone: "error" });
        } finally {
            setBusy(null);
        }
    };
    const duplicate = async (a: AgentRow) => {
        try {
            const r = await agentApi.create({ name: `${a.name} (copy)`.slice(0, 40) });
            await agentApi.save(r.agent.id, { config: a.config, analysis: a.analysis, ring_timeout_seconds: a.ring_timeout_seconds, phone_number_id: a.phone_number_id, step: a.step });
            reload();
            toast("Agent duplicated", { description: "The copy is a draft — deploy it to create it in Vapi." });
        } catch (e) {
            toast("Could not duplicate", { description: (e as Error).message, tone: "error" });
        }
    };
    const remove = async (a: AgentRow) => {
        if (!(await confirmDialog({ title: `Delete “${a.name}”?`, description: "The agent and its knowledge base are removed.", confirmLabel: "Delete agent", danger: true }))) return;
        const alsoVapi = !!a.vapi_assistant_id && (await confirmDialog({ title: "Also delete it from Vapi?", description: "Removes the assistant from your Vapi account too.", confirmLabel: "Delete in Vapi", cancelLabel: "Keep in Vapi", danger: true }));
        try {
            await agentApi.remove(a.id, alsoVapi);
            reload();
            toast("Agent deleted", { tone: "info" });
        } catch (e) {
            toast("Could not delete", { description: (e as Error).message, tone: "error" });
        }
    };

    if (editing) {
        return (
            <Page width="max-w-6xl">
                <div data-guide="deploy">
                <AgentWizard
                    key={editing.id}
                    initial={editing}
                    onChanged={reload}
                    onClose={() => setEditing(null)}
                    onOpenSetup={() => {
                        setEditing(null);
                        go("setup");
                    }}
                />
                </div>
            </Page>
        );
    }

    const list = agents ?? [];
    const live = list.filter((a) => a.vapi_assistant_id);

    return (
        <Page>
            <PageHeader
                icon={Bot}
                accent={ACCENT}
                eyebrow="Voice · Agent studio"
                title="Voice agents"
                description="1) Connect Vapi, Twilio and a phone number. 2) Build an agent step by step — voice, prompt, knowledge, tools, call analysis — and deploy it to your Vapi account. 3) Use it in a campaign."
                actions={
                    <Button variant="primary" icon={Plus} loading={busy === "new"} disabled={full} onClick={() => create()}>
                        Build from scratch
                    </Button>
                }
            />

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Vapi" value={!api.credsLoaded ? "Checking…" : api.vapiConnected ? "Connected" : "Not connected"} hint={api.vapiSavedForWorkspace ? "Key saved for the workspace" : "Finish Setup"} icon={Waves} accent={api.vapiConnected ? "#10B981" : "#F59E0B"} />
                <StatCard label="Twilio" value={!api.credsLoaded ? "Checking…" : api.twilioConnected ? "Connected" : "Not connected"} hint="Your phone numbers" icon={Phone} accent={api.twilioConnected ? "#10B981" : "#F59E0B"} />
                <StatCard label="Agents" value={list.length} hint={`${live.length} live in Vapi`} icon={Bot} accent={ACCENT} />
                <StatCard label="Templates" value={TEMPLATES.length} hint={plan && plan.limits.templates >= 0 ? `${plan.limits.templates} on the ${plan.limits.name} plan` : "Ready to customise"} icon={LayoutTemplate} accent="#3B82F6" />
            </div>

            <Tabs
                value={tab}
                onChange={go}
                tabs={[
                    { value: "setup", label: "1 · Setup", icon: ListChecks },
                    { value: "numbers", label: "Phone numbers", icon: PhoneCall },
                    { value: "agents", label: "2 · Agents", icon: Bot },
                    { value: "templates", label: "Templates", icon: LayoutTemplate },
                ]}
            />

            {error && <p className="text-[13px]" style={{ color: "rgb(var(--danger))" }}>{error}</p>}

            {full && (tab === "agents" || tab === "templates") && (
                <PlanLock>
                    The {plan.limits.name} plan includes {plan.limits.agents} voice agent{plan.limits.agents === 1 ? "" : "s"}. Edit or delete one, or upgrade to build more.
                </PlanLock>
            )}

            {tab === "setup" && <VapiSetup agents={asLegacy(list)} onGoToBuilder={() => go("agents")} />}
            {tab === "numbers" && <VapiNumbersPanel agents={asLegacy(list)} />}

            {tab === "agents" && (
                <div data-guide="deploy">
                {agents === null ? (
                    <p className="py-10 text-center text-[13px]" style={{ color: "var(--text-3)" }}>Loading agents…</p>
                ) : list.length === 0 ? (
                    <div className="grid gap-3 md:grid-cols-2">
                        <ChoiceCard accent={ACCENT} onClick={() => !full && create()}>
                            <ProviderTile icon={Wand2} color={ACCENT} />
                            <p className="mt-3 text-[14px] font-semibold text-fg">Build from scratch</p>
                            <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>Your own script and settings. Seven guided steps with help on each, saved as you go.</p>
                        </ChoiceCard>
                        <ChoiceCard accent="#10B981" onClick={() => go("templates")}>
                            <ProviderTile icon={LayoutTemplate} color="#10B981" />
                            <p className="mt-3 text-[14px] font-semibold text-fg">Start from a template</p>
                            <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>SDR, appointment setter, receptionist, support and more.</p>
                        </ChoiceCard>
                    </div>
                ) : (
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        {shownAgents.map((a) => (
                            <div key={a.id} className="glass glass-hover flex flex-col rounded-2xl p-4">
                                <div className="flex items-start gap-3">
                                    <ProviderTile icon={Bot} color={ACCENT} />
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="truncate text-[14px] font-semibold text-fg">{a.name}</p>
                                            {a.vapi_assistant_id ? <Badge tone="green" dot>Live</Badge> : <Badge tone="slate" dot>Draft · step {Math.min(a.step + 1, 7)}/7</Badge>}
                                        </div>
                                        <p className="mt-0.5 truncate text-[12px]" style={{ color: "var(--text-3)" }}>
                                            {a.config.personaName} from {a.config.businessName || "—"} · {a.config.language}
                                        </p>
                                    </div>
                                </div>
                                <div className="mt-4 grid grid-cols-2 gap-2">
                                    <Info k="Voice" v={`${a.config.voice.name} · ${a.config.voice.provider}`} />
                                    <Info k="Knowledge" v={a.kb?.ready ? `${a.kb.ready} sources · ${a.kb.chunks} passages` : "None"} />
                                    <Info k="Variables" v={a.variables.length ? a.variables.map((v) => `{{${v}}}`).join(" ") : "None"} />
                                    <Info k="Ring timeout" v={`${a.ring_timeout_seconds}s`} />
                                </div>
                                <div className="mt-4 flex items-center justify-between gap-2 border-t pt-3" style={{ borderColor: "var(--line)" }}>
                                    <div className="flex gap-1">
                                        {a.vapi_assistant_id && <Button variant="ghost" size="sm" icon={ExternalLink} aria-label="Open in Vapi" onClick={() => window.open(`https://dashboard.vapi.ai/assistants/${a.vapi_assistant_id}`, "_blank")} />}
                                        <Button variant="ghost" size="sm" icon={Copy} aria-label="Duplicate" disabled={full} onClick={() => duplicate(a)} />
                                        <Button variant="ghost" size="sm" icon={Trash2} aria-label="Delete agent" onClick={() => remove(a)} />
                                    </div>
                                    <Button size="sm" variant={a.vapi_assistant_id ? "secondary" : "primary"} icon={a.vapi_assistant_id ? undefined : Rocket} onClick={() => setEditing(a)}>
                                        {a.vapi_assistant_id ? "Edit agent" : "Continue building"}
                                    </Button>
                                </div>
                            </div>
                        ))}
                        <button
                            type="button"
                            disabled={full}
                            onClick={() => create()}
                            className="glass-inset flex min-h-[200px] disabled:cursor-not-allowed disabled:opacity-50 flex-col items-center justify-center gap-2 rounded-2xl text-[13px] font-semibold transition-colors hover:bg-tint/[0.04]"
                            style={{ borderStyle: "dashed", color: "var(--text-2)" }}
                        >
                            <Plus size={18} /> Build from scratch
                        </button>
                    </div>
                )}
                <Pager {...agentPager} />
                </div>
            )}

            {tab === "templates" && <TemplatesGallery busy={busy} full={full} tier={plan?.tier} onUse={(id) => create(id)} onScratch={() => create()} />}
        </Page>
    );
}

/** Ready-made agents per industry: full script, voice, voicemail, tools and call-analysis preset. */
function TemplatesGallery({ busy, full, tier, onUse, onScratch }: { busy: string | null; full: boolean; tier?: keyof typeof PLAN_LIMITS; onUse: (id: string) => void; onScratch: () => void }) {
    const locked = (id: string) => !!tier && !templateAllowed(tier, id);
    const cats = ["All", ...Array.from(new Set(TEMPLATES.map((t) => t.category)))];
    const [cat, setCat] = useState("All");
    const [open, setOpen] = useState<string | null>(null);
    // the ones this plan can use come first
    const list = TEMPLATES.filter((t) => cat === "All" || t.category === cat).sort((x, y) => Number(locked(x.id)) - Number(locked(y.id)));
    // two rows of three at a time; picking another category starts again at page 1
    const { rows, pager } = usePaged(list, 6, cat);
    const top = useRef<HTMLDivElement>(null);
    const toPage = (n: number) => {
        pager.onPage(n);
        top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    return (
        <div ref={top} className="scroll-mt-4 space-y-4" data-guide="template">
            <p className="text-[13px]" style={{ color: "var(--text-2)" }}>
                Click <b className="text-fg">Use template</b> and you get a complete agent: call script, first message, voicemail message, voice, tools and the matching call-analysis preset. Your company name is filled in from your workspace, and everything stays editable.
            </p>
            <div className="glass-inset flex flex-wrap items-center gap-3 rounded-xl px-3.5 py-3">
                <Wand2 size={16} className="shrink-0 text-violet2" />
                <p className="min-w-0 flex-1 text-[12.5px]" style={{ color: "var(--text-2)" }}>
                    <b className="text-fg">None of these fit?</b> Build your own agent from scratch, with help on every step. Available on every plan.
                </p>
                <Button size="sm" variant="primary" icon={Plus} loading={busy === "new"} disabled={full} onClick={onScratch}>
                    Build from scratch
                </Button>
            </div>
            {tier && PLAN_LIMITS[tier].templates >= 0 && (
                <PlanLock>
                    The {PLAN_LIMITS[tier].name} plan can use {PLAN_LIMITS[tier].templates} of {TEMPLATES.length} templates. {tier === "free" ? `Basic unlocks ${PLAN_LIMITS.basic.templates}, Growth all of them.` : "Growth unlocks all of them."}
                </PlanLock>
            )}
            <div className="flex flex-wrap gap-1.5">
                {cats.map((c) => (
                    <button
                        key={c}
                        type="button"
                        onClick={() => setCat(c)}
                        className="rounded-full px-3 py-1 text-[12px] font-semibold transition-colors"
                        style={{ background: cat === c ? "rgba(167,139,250,0.18)" : "rgb(var(--tint) / 0.04)", color: cat === c ? "rgb(var(--violet))" : "var(--text-2)" }}
                    >
                        {c}
                    </button>
                ))}
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {rows.map((t) => {
                    const vars = extractVariables({ firstMessage: t.config.firstMessage ?? "", systemPrompt: t.config.systemPrompt ?? "", voicemailMessage: t.config.voicemailMessage ?? "" }).filter((v) => !["agent_name", "business_name"].includes(v));
                    const preset = presetById(t.analysisPreset);
                    return (
                        <div key={t.id} className="glass glass-hover flex flex-col rounded-2xl p-4">
                            <div className="flex items-center justify-between gap-2">
                                <ProviderTile icon={Sparkles} color={t.color} size={36} />
                                <span className="flex gap-1.5">
                                    {locked(t.id) && <Badge tone="amber">{PLAN_LIMITS[templateTier(t.id)].name} plan</Badge>}
                                    <Badge tone="slate">{t.category}</Badge>
                                </span>
                            </div>
                            <p className="mt-3 text-[14px] font-semibold text-fg">{t.name}</p>
                            <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>{t.description}</p>
                            <p className="mt-3 rounded-lg bg-tint/[0.04] px-3 py-2 text-[12px] italic leading-relaxed" style={{ color: "var(--text-2)" }}>
                                “{(t.config.firstMessage ?? "").replace(/\{\{\s*agent_name\s*\}\}/g, t.config.personaName ?? "Sarah").replace(/\{\{\s*business_name\s*\}\}/g, "your company")}”
                            </p>
                            <div className="mt-3 space-y-1 text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                <p>
                                    Agent <b className="text-fg">{t.config.personaName}</b> · voice {t.config.voice?.name} ({t.config.voice?.accent}) · <span className="capitalize">{t.config.direction}</span>
                                </p>
                                <p>Call analysis: <b className="text-fg">{preset?.name}</b></p>
                                <p>Lead columns used: {vars.map((v) => `{{${v}}}`).join(" ") || "none"}</p>
                            </div>
                            <div className="mt-auto flex gap-2 pt-4">
                                <Button className="flex-1" size="sm" variant="ghost" disabled={locked(t.id)} onClick={() => setOpen(t.id)}>
                                    View script
                                </Button>
                                <Button className="flex-1" size="sm" variant="secondary" icon={locked(t.id) ? Lock : undefined} disabled={locked(t.id) || full} loading={busy === t.id} onClick={() => onUse(t.id)}>
                                    Use template
                                </Button>
                            </div>
                        </div>
                    );
                })}
            </div>
            <Pager {...pager} onPage={toPage} className="!pt-0" />
            <TemplatePreviewModal template={TEMPLATES.find((t) => t.id === open) ?? null} open={!!open} disabled={full} onClose={() => setOpen(null)} busy={!!open && busy === open} onUse={(id) => (onUse(id), setOpen(null))} />
        </div>
    );
}

function Info({ k, v }: { k: string; v: string }) {
    return (
        <div className="glass-inset min-w-0 rounded-lg px-3 py-2">
            <p className="text-[11.5px] font-medium " style={{ color: "var(--text-3)" }}>{k}</p>
            <p className="mt-0.5 truncate text-[12px] text-fg">{v}</p>
        </div>
    );
}
