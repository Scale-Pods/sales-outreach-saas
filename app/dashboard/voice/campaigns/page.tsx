"use client";

import { Pager, usePaged } from "@/components/ui/pager";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
    AlertTriangle, ArrowRight, Bot, CheckCircle2, Circle, Database, KeyRound, Lock, Phone, PhoneCall, Plus, Radio, Rocket, Settings2, Upload, Users,
} from "lucide-react";
import { Badge, Button, Callout, Card, EmptyState, Field, Input, Modal, Page, PageHeader, Select, Stepper, ToggleRow, fmtDate, toast, NumberStepper } from "@/components/saas/ui";
import { ScheduleEditor, defaultSchedule, scheduleSummary } from "@/components/voice/campaigns/schedule-editor";
import type { CallSchedule } from "@/components/voice/campaigns/schedule-editor";
import { PlanLock } from "@/components/voice/studio/plan-lock";
import { useVoicePlan } from "@/lib/platform/use-voice-plan";
import { PlanUsage } from "@/components/voice/campaigns/plan-usage";
import { CallLines } from "@/components/voice/campaigns/call-lines";
import { CampaignDetail, STATUS_TONE } from "@/components/voice/campaigns/campaign-detail";
import { InboundFields, newInboundChoice, saveInbound } from "@/components/voice/campaigns/inbound-agent";
import { useVoiceApi } from "@/lib/voice/vapi/client";
import type { VapiNumber } from "@/lib/voice/vapi/client";
import { STACKS, isDialnexaAgent } from "@/lib/voice/stack";
import { useVoiceProfile } from "@/lib/voice/use-profile";

const ACCENT = "#8B5CF6";

type Workspace = {
    configured: boolean;
    signedInWithWorkspace: boolean;
    email?: string;
    workspace?: { id: string; name: string; plan: string };
    limits?: { max_calls_per_lead: number; max_cadence_days: number; max_concurrent_calls: number };
    settings?: Record<string, any> | null;
    counters?: { active_calls: number; dialed_today: number; due_now: number };
    campaigns?: { total: number; active: number };
    hasCalls?: boolean;
};
type CampaignItem = {
    id: string;
    name: string;
    status: string;
    assistantId: string;
    phoneNumberId: string;
    createdAt: string;
    schedule: CallSchedule;
    stats: Record<string, number> | null;
};
type Assistant = { id: string; name: string; numberId: string | null; variables: string[]; direction: string; inboundId: string | null };

/** Agents that can answer incoming calls, with the Vapi assistant that does it. */
const inboundAgentsOf = (list: Assistant[] | null) => (list ?? []).flatMap((a) => (a.inboundId ? [{ id: a.inboundId, name: a.direction === "both" ? `${a.name} (incoming)` : a.name }] : []));
type Live = {
    counters: { active_calls: number; dialed_today: number; due_now: number; max_concurrent: number } | null;
    live: { id: string; call_no: number; status: string; claimed_at: string; leads: { first_name: string | null; last_name: string | null; phone: string } | null }[];
    next: { id: string; call_no: number; scheduled_for: string; error: string | null; leads: { first_name: string | null; last_name: string | null; phone: string } | null }[];
    recent: { call_id: string; call_no: number | null; customer_name: string | null; customer_phone: string | null; started_at: string | null; duration_seconds: number | null; outcome_status: string | null; sentiment: string | null; note: string | null; call_reply_track: boolean }[];
};

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", headers: { "Content-Type": "application/json" }, ...init });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || `Request failed (${res.status})`);
    return d as T;
}
const who = (l: { first_name: string | null; last_name: string | null; phone: string } | null) =>
    l ? [l.first_name, l.last_name].filter(Boolean).join(" ") || l.phone : "—";

export default function VoiceCampaignsPage() {
    const api = useVoiceApi();
    const [ws, setWs] = useState<Workspace | null>(null);
    const [campaigns, setCampaigns] = useState<CampaignItem[] | null>(null);
    const [assistants, setAssistants] = useState<Assistant[] | null>(null);
    const [numbers, setNumbers] = useState<VapiNumber[] | null>(null);
    const [vapiError, setVapiError] = useState<string | null>(null);
    const [live, setLive] = useState<Live | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        const id = new URLSearchParams(window.location.search).get("campaign");
        if (id) setOpenId(id);
    }, []);
    const openCampaign = (id: string | null) => {
        setOpenId(id);
        history.replaceState(null, "", id ? `?campaign=${id}` : window.location.pathname);
    };

    const loadWs = useCallback(() => getJson<Workspace>("/api/voice/workspace").then(setWs).catch((e) => setWs({ configured: false, signedInWithWorkspace: false, email: (e as Error).message })), []);
    const loadCampaigns = useCallback(() => getJson<{ campaigns: CampaignItem[] }>("/api/voice/campaigns").then((r) => setCampaigns(r.campaigns)).catch(() => setCampaigns([])), []);
    const loadLive = useCallback(() => getJson<Live>("/api/voice/live").then(setLive).catch(() => undefined), []);
    const loadVapi = useCallback(async () => {
        try {
            // Agents built in Agent studio (voice_agents) that are deployed to Vapi
            const [a, n] = await Promise.all([getJson<{ agents: { name: string; vapi_assistant_id: string | null; phone_number_id: string | null; variables: string[]; config?: { direction?: string; inboundAssistantId?: string | null } }[] }>("/api/voice/agents"), api.listNumbers()]);
            // only agents deployed to the setup in use (old ones have to be deployed again)
            setAssistants(a.agents.filter((x) => x.vapi_assistant_id && isDialnexaAgent(x.vapi_assistant_id) === (api.stack === "dialnexa")).map((x) => ({ id: x.vapi_assistant_id!, name: x.name, numberId: x.phone_number_id, variables: x.variables, direction: x.config?.direction ?? "outbound", inboundId: x.config?.direction === "inbound" ? x.vapi_assistant_id : x.config?.direction === "both" ? (x.config.inboundAssistantId ?? null) : null })));
            setNumbers(n.numbers);
            setVapiError(null);
        } catch (e) {
            setVapiError((e as Error).message);
            setAssistants([]);
            setNumbers([]);
        }
    }, [api.listNumbers, api.stack]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        loadWs();
    }, [loadWs]);
    const ready = !!ws?.configured && !!ws?.signedInWithWorkspace;
    useEffect(() => {
        if (!ready) return;
        loadCampaigns();
        loadLive();
    }, [ready, loadCampaigns, loadLive]);
    useEffect(() => {
        if (api.vapiConnected) loadVapi();
    }, [api.vapiConnected, loadVapi]);
    const anyActive = (campaigns ?? []).some((c) => c.status === "active") || (live?.live.length ?? 0) > 0;
    useEffect(() => {
        if (!ready || !anyActive || openId) return;
        const t = setInterval(() => {
            loadLive();
            loadCampaigns();
        }, 5000);
        return () => clearInterval(t);
    }, [ready, anyActive, openId, loadLive, loadCampaigns]);

    const [find, setFind] = useState("");
    const [state, setStateFilter] = useState("");
    const found = (campaigns ?? []).filter((c) => (!state || (state === "draft" ? c.status !== "active" && c.status !== "paused" : c.status === state)) && c.name.toLowerCase().includes(find.trim().toLowerCase()));
    const { rows: shownCampaigns, pager } = usePaged(found, 8, `${find}|${state}`);

    const limits = ws?.limits ?? { max_calls_per_lead: 3, max_cadence_days: 30, max_concurrent_calls: 4 };
    const plan = useVoicePlan(campaigns?.length);
    // only Free caps how many campaigns exist; paid plans cap how many run at once (checked at launch)
    const full = !!plan && plan.limits.period === "total" && (campaigns?.length ?? 0) >= plan.limits.campaigns;
    const assistantName = (id: string) => assistants?.find((a) => a.id === id)?.name ?? "Agent";

    if (openId && ready) {
        return (
            <Page>
                <CampaignDetail
                    id={openId}
                    limits={limits}
                    inboundAgents={inboundAgentsOf(assistants)}
                    onBack={() => {
                        openCampaign(null);
                        loadCampaigns();
                        loadLive();
                    }}
                />
            </Page>
        );
    }

    return (
        <Page>
            <PageHeader
                icon={Rocket}
                accent={ACCENT}
                eyebrow="Voice · Campaigns"
                title="Voice campaigns"
                description="Upload leads, choose the days, gaps and times of each call, and the AI agent calls them — up to your concurrency limit at once, the next call starting as soon as a line frees up."
                actions={
                    <span data-guide="campaign" className="inline-flex rounded-xl">
                        <Button variant="primary" icon={Plus} disabled={!ready || full} onClick={() => setCreating(true)}>
                            New campaign
                        </Button>
                    </span>
                }
            />

            {ws && <Checklist ws={ws} api={api} assistants={assistants} numbers={numbers} vapiError={vapiError} campaigns={campaigns} onSynced={loadWs} onCreate={() => setCreating(true)} />}

            {full && (
                <PlanLock>
                    The {plan!.limits.name} plan includes {plan!.limits.campaigns} campaign{plan!.limits.campaigns === 1 ? "" : "s"}. Keep using this one, or upgrade to create more.
                </PlanLock>
            )}

            {plan && <PlanUsage plan={plan} />}

            {ready && live && <LivePanel live={live} />}

            {ready && (
                <Card title="Campaigns" icon={PhoneCall} accent={ACCENT}>
                    {campaigns === null ? (
                        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>Loading…</p>
                    ) : campaigns.length === 0 ? (
                        <EmptyState
                            icon={Rocket}
                            title="No voice campaigns yet"
                            description="Create one, upload a CSV of leads, launch — calls start within a minute during your calling hours."
                            action={<Button variant="primary" icon={Plus} disabled={full} onClick={() => setCreating(true)}>New campaign</Button>}
                        />
                    ) : (
                        <>
                        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_200px]">
                            <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search campaigns" aria-label="Search campaigns" />
                            <Select aria-label="Campaign status" value={state} onChange={(e) => setStateFilter(e.target.value)} options={[{ value: "", label: "All statuses" }, { value: "active", label: "Calling" }, { value: "paused", label: "Paused" }, { value: "draft", label: "Not launched" }]} />
                        </div>
                        {!found.length && <p className="py-4 text-center text-[13px] text-fg-3">No campaigns match.</p>}
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            {shownCampaigns.map((c) => {
                                const s = c.stats ?? {};
                                return (
                                    <button key={c.id} type="button" onClick={() => openCampaign(c.id)} className="glass glass-hover min-w-0 rounded-2xl p-4 text-left">
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="truncate text-[14px] font-semibold text-fg">{c.name}</p>
                                            <Badge tone={c.status === "active" ? "green" : c.status === "paused" ? "amber" : "slate"} dot>
                                                {c.status === "active" ? "Calling" : c.status}
                                            </Badge>
                                        </div>
                                        <p className="mt-1 truncate text-[12px]" style={{ color: "var(--text-3)" }}>
                                            {assistantName(c.assistantId)} · {scheduleSummary(c.schedule)}
                                        </p>
                                        <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                                            {[
                                                ["Leads", s.leads ?? 0],
                                                ["Live", s.live ?? 0],
                                                ["Connected", s.connected ?? 0],
                                                ["Real conversations", s.reply_tracked ?? 0],
                                            ].map(([l, v]) => (
                                                <div key={l as string} className="glass-inset rounded-lg px-2 py-1.5">
                                                    <p className="text-[15px] font-bold text-fg">{v}</p>
                                                    <p className="text-[10.5px]" style={{ color: "var(--text-3)" }}>{l}</p>
                                                </div>
                                            ))}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                        <Pager {...pager} />
                        </>
                    )}
                </Card>
            )}

            {ready && ws?.settings && <SettingsCard settings={ws.settings} limits={limits} onSaved={loadWs} />}

            <CreateCampaign
                open={creating}
                onClose={() => setCreating(false)}
                assistants={assistants}
                numbers={numbers}
                vapiError={vapiError}
                limits={limits}
                onCreated={(id) => {
                    setCreating(false);
                    loadCampaigns();
                    openCampaign(id);
                }}
            />
        </Page>
    );
}

/* ───────────────────────── Getting-started checklist ───────────────────────── */

function Checklist({
    ws, api, assistants, numbers, vapiError, campaigns, onSynced, onCreate,
}: {
    ws: Workspace;
    api: ReturnType<typeof useVoiceApi>;
    assistants: Assistant[] | null;
    numbers: VapiNumber[] | null;
    vapiError: string | null;
    campaigns: CampaignItem[] | null;
    onSynced: () => void;
    onCreate: () => void;
}) {
    const [syncing, setSyncing] = useState(false);
    const dbOk = ws.configured && ws.signedInWithWorkspace;
    const vapiOk = api.vapiSavedForWorkspace;
    const stack = STACKS[api.stack];
    const numOk = (numbers ?? []).length > 0;
    const agentOk = (assistants ?? []).length > 0;
    const campOk = (campaigns ?? []).some((c) => (c.stats?.leads ?? 0) > 0);
    const launched = (campaigns ?? []).some((c) => c.status === "active");
    const firstCall = !!ws.hasCalls;
    const steps = [
        { ok: dbOk, title: "Workspace database", icon: Database, text: dbOk ? `Signed in to ${ws.workspace?.name}` : !ws.configured ? "Server is missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY." : "Sign out and sign in again to load your workspace." },
        { ok: vapiOk, title: `${stack.voice} key saved`, icon: KeyRound, text: vapiOk ? "Stored encrypted for your workspace" : `Create a ${stack.voice} account, add balance and paste the API key.`, href: "/dashboard/voice/setup#setup" },
        { ok: numOk || (api.stack === "maqsam_vapi" && (campaigns ?? []).length > 0), title: "Phone number", icon: Phone, text: numOk ? `${numbers!.length} number${numbers!.length === 1 ? "" : "s"} in ${stack.voice}` : api.stack === "dialnexa" ? "Buy a number in Dialnexa." : api.stack === "maqsam_vapi" ? "Connect your Maqsam line." : "Connect Twilio and import or buy a number.", href: "/dashboard/voice/setup#numbers" },
        { ok: agentOk, title: "Voice agent", icon: Bot, text: agentOk ? `${assistants!.length} agent${assistants!.length === 1 ? "" : "s"} in ${stack.voice}` : "Build an agent from a template and deploy it.", href: "/dashboard/voice/setup#agents" },
        { ok: campOk, title: "Campaign + leads", icon: Upload, text: campOk ? "Leads uploaded" : "Create a campaign, set the call schedule, upload a CSV." },
        { ok: launched && firstCall, title: "First call", icon: PhoneCall, text: firstCall ? "Calls are flowing" : launched ? "Launched — waiting for calling hours / the scheduler" : "Launch the campaign." },
    ];
    const done = steps.filter((s) => s.ok).length;
    if (done === steps.length) return null;

    return (
        <Card title={`Get your first call live · ${done}/${steps.length}`} description="Do these once. After that you only upload leads." icon={Rocket} accent={ACCENT}>
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {steps.map((s, i) => (
                    <div key={s.title} className="glass-inset flex items-start gap-3 rounded-xl px-3 py-3">
                        {s.ok ? <CheckCircle2 size={18} className="mt-0.5 shrink-0" style={{ color: "#10B981" }} /> : <Circle size={18} className="mt-0.5 shrink-0" style={{ color: "var(--text-3)" }} />}
                        <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold text-fg">
                                {i + 1}. {s.title}
                            </p>
                            <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>{s.text}</p>
                            {!s.ok && s.href && dbOk && (
                                <Button size="sm" variant="ghost" className="mt-1 !px-0" iconRight={ArrowRight} href={s.href}>
                                    Open
                                </Button>
                            )}
                            {!s.ok && i === 1 && dbOk && api.vapiKey && (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    className="mt-1"
                                    loading={syncing}
                                    onClick={async () => {
                                        setSyncing(true);
                                        try {
                                            await api.connect("vapi", { apiKey: api.vapiKey });
                                            toast("Vapi key saved for the workspace");
                                            onSynced();
                                        } catch (e) {
                                            toast("Could not save the key", { description: (e as Error).message, tone: "error" });
                                        } finally {
                                            setSyncing(false);
                                        }
                                    }}
                                >
                                    Save this browser&apos;s key to the workspace
                                </Button>
                            )}
                            {!s.ok && i === 4 && dbOk && vapiOk && (
                                <Button size="sm" variant="ghost" className="mt-1 !px-0" iconRight={ArrowRight} onClick={onCreate}>
                                    New campaign
                                </Button>
                            )}
                        </div>
                    </div>
                ))}
            </div>
            {vapiError && api.vapiConnected && (
                <div className="mt-3">
                    <Callout tone="amber" title={stack.voice}>{vapiError}</Callout>
                </div>
            )}
        </Card>
    );
}

/* ───────────────────────── Live monitor ───────────────────────── */

function LivePanel({ live }: { live: Live }) {
    const c = live.counters;
    return (
        <Card
            title="Live calls"
            description="Refreshes every 5 seconds while a campaign is calling."
            icon={Radio}
            accent="#2DD4BF"
            actions={
                c && (
                    <div className="flex flex-wrap gap-2">
                        <Badge tone="teal" dot={c.active_calls > 0}>{c.active_calls}/{c.max_concurrent} lines busy</Badge>
                        <Badge tone="slate">{c.dialed_today} called today</Badge>
                        <Badge tone={c.due_now ? "blue" : "slate"}>{c.due_now} due now</Badge>
                    </div>
                )
            }
        >
            <div className="grid gap-4 lg:grid-cols-3">
                <div>
                    <p className="mb-2 text-[11px] font-medium " style={{ color: "var(--text-3)" }}>On the line</p>
                    {live.live.length === 0 ? (
                        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>No call in progress.</p>
                    ) : (
                        live.live.map((x) => (
                            <div key={x.id} className="mb-1.5 flex items-center justify-between gap-2 text-[12.5px]">
                                <span className="truncate text-fg">{who(x.leads)} · call_{x.call_no}</span>
                                <Badge tone={STATUS_TONE[x.status] ?? "blue"} dot>{x.status.replace("_", " ")}</Badge>
                            </div>
                        ))
                    )}
                </div>
                <div>
                    <p className="mb-2 text-[11px] font-medium " style={{ color: "var(--text-3)" }}>Next in queue</p>
                    {live.next.length === 0 ? (
                        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>Nothing queued.</p>
                    ) : (
                        live.next.slice(0, 6).map((x) => (
                            <div key={x.id} className="mb-1.5 flex items-center justify-between gap-2 text-[12.5px]">
                                <span className="truncate text-fg">{who(x.leads)} · call_{x.call_no}</span>
                                <span style={{ color: x.error ? "rgb(var(--danger))" : "var(--text-3)" }} title={x.error ?? undefined}>
                                    {new Date(x.scheduled_for) <= new Date() ? "due" : fmtDate(x.scheduled_for, true)}
                                    {x.error ? " · retry" : ""}
                                </span>
                            </div>
                        ))
                    )}
                </div>
                <div>
                    <p className="mb-2 text-[11px] font-medium " style={{ color: "var(--text-3)" }}>Latest results</p>
                    {live.recent.length === 0 ? (
                        <p className="text-[12.5px]" style={{ color: "var(--text-3)" }}>No finished calls yet.</p>
                    ) : (
                        live.recent.slice(0, 6).map((x) => (
                            <div key={x.call_id} className="mb-1.5 flex items-center justify-between gap-2 text-[12.5px]">
                                <span className="truncate text-fg" title={x.note ?? undefined}>
                                    {x.customer_name || x.customer_phone || "—"}
                                    {x.duration_seconds != null ? ` · ${Math.round(Number(x.duration_seconds))}s` : ""}
                                </span>
                                <span className="flex shrink-0 gap-1">
                                    {x.call_reply_track && <Badge tone="amber">contacted</Badge>}
                                    <Badge tone={STATUS_TONE[x.outcome_status ?? ""] ?? "slate"}>{(x.sentiment || x.outcome_status || "…").replace(/_/g, " ")}</Badge>
                                </span>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </Card>
    );
}

/* ───────────────────────── Workspace calling settings ───────────────────────── */

function SettingsCard({ settings, limits, onSaved }: { settings: Record<string, any>; limits: NonNullable<Workspace["limits"]>; onSaved: () => void }) {
    const provider = STACKS[useVoiceProfile().stack].voice;
    const pick = (s: Record<string, any>) => ({
        max_concurrent: s.max_concurrent,
        ring_timeout_seconds: s.ring_timeout_seconds,
        max_call_seconds: s.max_call_seconds,
        reply_track_seconds: s.reply_track_seconds ?? 18,
        stop_on_reply_track: s.stop_on_reply_track ?? true,
        stop_on_positive: s.stop_on_positive,
        stop_on_dnd: s.stop_on_dnd,
        stop_email_on_positive: s.stop_email_on_positive,
    });
    const locked = !settings.concurrency_unlocked;
    const [d, setD] = useState(() => pick(settings));
    const [saving, setSaving] = useState(false);
    useEffect(() => setD(pick(settings)), [settings]);
    const dirty = useMemo(() => JSON.stringify(d) !== JSON.stringify(pick(settings)), [d, settings]);
    const num = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement>) => setD({ ...d, [k]: Number(e.target.value) });

    return (
        <Card
            title="Calling settings"
            description="Apply to every campaign in the workspace."
            icon={Settings2}
            accent={ACCENT}
            footer={
                <Button
                    variant="primary"
                    disabled={!dirty}
                    loading={saving}
                    onClick={async () => {
                        setSaving(true);
                        try {
                            const { max_concurrent, ...rest } = d;
                            await getJson("/api/voice/workspace", { method: "PUT", body: JSON.stringify(locked ? rest : { max_concurrent, ...rest }) });
                            toast("Calling settings saved");
                            onSaved();
                        } catch (e) {
                            toast("Not saved", { description: (e as Error).message, tone: "error" });
                        } finally {
                            setSaving(false);
                        }
                    }}
                >
                    Save settings
                </Button>
            }
        >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <Field
                    label={
                        <span className="inline-flex items-center gap-1.5">
                            Calls at the same time {locked && <Lock size={12} style={{ color: "rgb(var(--warning))" }} />}
                        </span>
                    }
                    hint={
                        settings.max_concurrent > 4
                            ? `4 are included, ${settings.max_concurrent - 4} added from your ${provider} account. The next call starts when one ends.`
                            : locked
                            ? "The next call starts when one ends. To run more at once, get more call lines."
                            : `The next call starts when one ends. Extra lines come from ${provider}.`
                    }
                >
                    <NumberStepper min={1} max={Math.max(limits.max_concurrent_calls, d.max_concurrent)} value={d.max_concurrent} onChange={(v) => setD({ ...d, max_concurrent: v })} disabled={locked} />
                    <CallLines onChanged={onSaved} />
                </Field>
                <Field label="Ring timeout (s)" hint="Hang up if not answered.">
                    <NumberStepper min={10} max={60} suffix="s" value={d.ring_timeout_seconds} onChange={(v) => setD({ ...d, ring_timeout_seconds: v })} />
                </Field>
                <Field label="Real conversation after (s)" hint="A call picked up by the lead (not voicemail, a gatekeeper or an AI screener) that lasts longer than this marks the lead as contacted.">
                    <NumberStepper min={5} max={600} suffix="s" value={d.reply_track_seconds} onChange={(v) => setD({ ...d, reply_track_seconds: v })} />
                </Field>
                <Field label="Max call length (s)">
                    <NumberStepper min={30} max={3600} step={30} suffix="s" value={d.max_call_seconds} onChange={(v) => setD({ ...d, max_call_seconds: v })} />
                </Field>
            </div>
            <div className="mt-2 grid gap-x-8 md:grid-cols-2">
                <ToggleRow title="Never call contacted leads again" description="After a real conversation the lead's remaining calls are cancelled, in every campaign." checked={d.stop_on_reply_track} onChange={(v) => setD({ ...d, stop_on_reply_track: v })} />
                <ToggleRow title="Stop calling positive leads" description="When the AI rates a call positive." checked={d.stop_on_positive} onChange={(v) => setD({ ...d, stop_on_positive: v })} />
                <ToggleRow title="Stop calling on DND" description="When the lead asks not to be called." checked={d.stop_on_dnd} onChange={(v) => setD({ ...d, stop_on_dnd: v })} />
                <ToggleRow title="Stop emails for positive leads" description="Marks the lead replied so email sequences stop." checked={d.stop_email_on_positive} onChange={(v) => setD({ ...d, stop_email_on_positive: v })} />
            </div>
        </Card>
    );
}

/* ───────────────────────── Create campaign wizard ───────────────────────── */

function CreateCampaign({
    open, onClose, assistants, numbers, vapiError, limits, onCreated,
}: {
    open: boolean;
    onClose: () => void;
    assistants: Assistant[] | null;
    numbers: VapiNumber[] | null;
    vapiError: string | null;
    limits: NonNullable<Workspace["limits"]>;
    onCreated: (id: string) => void;
}) {
    const { stack: setupStack } = useVoiceApi();
    const waitingForNumber = setupStack === "maqsam_vapi" && !!numbers && numbers.length === 0;
    const [step, setStep] = useState(0);
    const [name, setName] = useState("");
    const [assistantId, setAssistantId] = useState("");
    const [numberId, setNumberId] = useState("");
    const [schedule, setSchedule] = useState<CallSchedule>(() => defaultSchedule(limits.max_calls_per_lead));
    const [saving, setSaving] = useState(false);
    const [inbound, setInbound] = useState(newInboundChoice);
    // an incoming-only agent cannot make the outbound calls
    const callers = (assistants ?? []).filter((a) => a.direction !== "inbound");

    useEffect(() => {
        if (!open) return;
        setInbound(newInboundChoice());
        setStep(0);
        setName("");
        setSchedule(defaultSchedule(limits.max_calls_per_lead));
    }, [open, limits.max_calls_per_lead]);
    useEffect(() => {
        if (!assistantId && callers.length) setAssistantId(callers[0].id);
    }, [callers, assistantId]);
    // the incoming agent is chosen in Agent studio (direction "both"): the campaign just follows the outbound agent it picked
    const incomingOf = callers.find((a) => a.id === assistantId)?.inboundId ?? "";
    useEffect(() => {
        setInbound((v) => (v.assistantId === incomingOf ? v : { ...v, assistantId: incomingOf }));
    }, [incomingOf]);
    // the agent's own number is the default "call from"
    useEffect(() => {
        const n = assistants?.find((a) => a.id === assistantId)?.numberId;
        if (n && numbers?.some((x) => x.id === n)) setNumberId(n);
    }, [assistantId, assistants, numbers]);
    useEffect(() => {
        if (!numberId && numbers?.length) setNumberId(numbers[0].id);
    }, [numbers, numberId]);

    const canNext = step === 0 ? !!name.trim() && !!assistantId && (!!numberId || waitingForNumber) : schedule.days.length > 0 && schedule.calls.length > 0;

    const create = async () => {
        setSaving(true);
        try {
            const r = await getJson<{ id: string }>("/api/voice/campaigns", { method: "POST", body: JSON.stringify({ name, assistantId, phoneNumberId: numberId, schedule }) });
            toast("Campaign created", { description: "Now upload your leads." });
            if (inbound.assistantId) await saveInbound(r.id, inbound).catch((e) => toast("Incoming calls not saved", { description: `${e.message} Set it on the campaign page.`, tone: "error" }));
            onCreated(r.id);
        } catch (e) {
            toast("Could not create the campaign", { description: (e as Error).message, tone: "error" });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            open={open}
            onClose={onClose}
            title="New voice campaign"
            description="Step 3 — uploading leads — happens on the campaign page."
            width={780}
            footer={
                <>
                    {step > 0 && <Button variant="ghost" onClick={() => setStep(step - 1)}>Back</Button>}
                    {step === 0 ? (
                        <Button variant="primary" disabled={!canNext} iconRight={ArrowRight} onClick={() => setStep(1)}>
                            Call schedule
                        </Button>
                    ) : (
                        <Button variant="primary" disabled={!canNext} loading={saving} iconRight={ArrowRight} onClick={create}>
                            Create &amp; upload leads
                        </Button>
                    )}
                </>
            }
        >
            <div className="space-y-5">
                <Stepper steps={["Agent & number", "Call schedule", "Leads"]} current={step} />
                {step === 0 && (
                    <div className="space-y-4">
                        <Field label="Campaign name" required>
                            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dubai realtors — Q4" autoFocus />
                        </Field>
                        {vapiError && <Callout tone="amber" title="Could not read your voice account">{vapiError}</Callout>}
                        <Field label="Outbound agent" hint="Calls your leads. Agents you built and deployed in Agent studio.">
                            {callers.length ? (
                                <Select value={assistantId} onChange={(e) => setAssistantId(e.target.value)} options={callers.map((a) => ({ value: a.id, label: a.name }))} />
                            ) : (
                                <Callout tone="amber" icon={AlertTriangle}>No deployed agent yet — build one in Agent studio → Agents and deploy it on the last step.</Callout>
                            )}
                        </Field>
                        <Field label="Call from" hint="One number per campaign. Numbers come from your voice setup (Agent studio → Phone numbers).">
                            {numbers && numbers.length ? (
                                <Select value={numberId} onChange={(e) => setNumberId(e.target.value)} options={numbers.map((n) => ({ value: n.id, label: `${n.number}${n.name ? ` · ${n.name}` : ""}` }))} />
                            ) : waitingForNumber ? (
                                <Callout tone="blue">Your Maqsam number is being arranged by ScalePods. Set the campaign up and add your leads now. When we connect the number it is attached to this campaign automatically, and then you can press Launch.</Callout>
                            ) : (
                                <Callout tone="amber" icon={AlertTriangle}>No phone number yet — connect one in Agent studio → Setup.</Callout>
                            )}
                        </Field>
                        <InboundFields value={inbound} onChange={setInbound} agents={inboundAgentsOf(assistants)} fixed />
                    </div>
                )}
                {step === 1 && (
                    <>
                        <ScheduleEditor value={schedule} onChange={setSchedule} maxCalls={limits.max_calls_per_lead} maxDays={limits.max_cadence_days} />
                        <Callout tone="blue" icon={Users}>
                            A lead who picks up and talks for longer than your set time (18 s by default) is marked as contacted and is never called again, in this or any other campaign. Voicemail, gatekeepers and AI call screeners don&apos;t count: those leads stay in the queue.
                        </Callout>
                    </>
                )}
            </div>
        </Modal>
    );
}
