"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, Clock, PhoneCall, PhoneIncoming, PhoneOutgoing, RefreshCw, Smile, Voicemail } from "lucide-react";
import { Badge, Button, Callout, EmptyState, Select, StatCard, cx, fmtDate, toast } from "@/components/saas/ui";
import { useAnalysisSettings, useVoiceApi } from "@/lib/voice/vapi/client";
import type { CallAnalysis, VapiCall } from "@/lib/voice/vapi/client";
import { Pager, usePaged } from "@/components/ui/pager";
import type { VoiceAgent } from "@/lib/voice/agents/templates";

const ACCENT = "#8B5CF6";

function sentimentTone(s: string | null, positive: string[]) {
    if (!s) return "slate" as const;
    const v = s.toLowerCase();
    if (positive.map((p) => p.toLowerCase()).includes(v)) return "green" as const;
    if (/neg|angry|dnd|not/.test(v)) return "red" as const;
    if (/hesit|gate|busy/.test(v)) return "amber" as const;
    return "blue" as const;
}

const dur = (s: number | null) => (s == null ? "—" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);

export function CallsPanel({ agents }: { agents: VoiceAgent[] }) {
    const api = useVoiceApi();
    const [analysis] = useAnalysisSettings();
    const [calls, setCalls] = useState<VapiCall[] | null>(null);
    const [results, setResults] = useState<Record<string, CallAnalysis>>({});
    const [store, setStore] = useState<{ configured: boolean; error?: string } | null>(null);
    const [agentFilter, setAgentFilter] = useState("");
    const [open, setOpen] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const names = useMemo(() => new Map(agents.filter((a) => a.externalId).map((a) => [a.externalId!, a.name])), [agents]);

    const load = async () => {
        if (!api.vapiConnected) return;
        setLoading(true);
        try {
            const [c, a] = await Promise.all([api.listCalls(agentFilter || undefined), api.listAnalyses().catch(() => ({ configured: false, analyses: [] as CallAnalysis[] }))]);
            setCalls(c.calls);
            setResults(Object.fromEntries(a.analyses.map((r) => [r.call_id, r])));
            setStore({ configured: a.configured, error: (a as { error?: string }).error });
        } catch (e) {
            toast("Could not load calls", { description: (e as Error).message, tone: "error" });
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => {
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [api.vapiConnected, agentFilter]);

    const paged = usePaged(calls ?? [], 10, agentFilter);
    if (!api.vapiConnected) return <EmptyState icon={PhoneCall} title="Connect Vapi to see calls" description="Calls, recordings and sentiment appear here once your Vapi account is connected." />;

    const list = calls ?? [];
    const analysed = list.filter((c) => results[c.id]);
    const positive = analysed.filter((c) => results[c.id].is_positive).length;
    const voicemail = analysed.filter((c) => results[c.id].is_voicemail).length;
    const avg = list.filter((c) => c.durationSeconds).reduce((a, c, _, arr) => a + (c.durationSeconds ?? 0) / arr.length, 0);

    return (
        <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Calls" value={list.length} hint="Latest 100 from Vapi" icon={PhoneCall} accent={ACCENT} />
                <StatCard label="Analysed" value={analysed.length} hint={store?.configured === false ? "Analysis store not set up" : "Sentiment scored"} icon={Smile} accent="#10B981" />
                <StatCard label="Positive" value={positive} hint={analysis.positive.join(", ")} icon={Smile} accent="#10B981" />
                <StatCard label="Avg. duration" value={dur(Math.round(avg) || null)} hint={`${voicemail} voicemails`} icon={Clock} accent="#F59E0B" />
            </div>

            {store?.configured === false && (
                <Callout tone="amber" title="Sentiment results aren't connected on this server yet">
                    Calls below come live from Vapi. To show sentiment, lead status and notes, set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY and run the voice_call_analyses migration (see docs/VOICE_SETUP_GUIDE.md).
                </Callout>
            )}
            {store?.error && <Callout tone="red">{store.error}</Callout>}

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <Select className="sm:max-w-xs" value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} options={[{ value: "", label: "All agents" }, ...[...names].map(([id, n]) => ({ value: id, label: n }))]} />
                <Button size="sm" variant="secondary" icon={RefreshCw} loading={loading} onClick={load}>
                    Refresh
                </Button>
            </div>

            {calls && list.length === 0 ? (
                <EmptyState icon={PhoneCall} title="No calls yet" description="Place a test call from Vapi setup → step 5." />
            ) : (
                <div className="glass overflow-x-auto rounded-2xl">
                    <table className="w-full min-w-[860px] text-left">
                        <thead>
                            <tr className="text-[11px] font-medium " style={{ color: "var(--text-3)" }}>
                                <th className="px-4 py-3 font-semibold">Contact</th>
                                <th className="px-4 py-3 font-semibold">Agent</th>
                                <th className="px-4 py-3 font-semibold">When</th>
                                <th className="px-4 py-3 font-semibold">Duration</th>
                                <th className="px-4 py-3 font-semibold">Sentiment</th>
                                <th className="px-4 py-3 font-semibold">Lead status</th>
                                <th className="w-10 px-4 py-3" />
                            </tr>
                        </thead>
                        <tbody>
                            {paged.rows.map((c) => {
                                const r = results[c.id];
                                const isOpen = open === c.id;
                                const Dir = c.type === "inboundPhoneCall" ? PhoneIncoming : PhoneOutgoing;
                                return (
                                    <Fragment key={c.id}>
                                        <tr className={cx("cursor-pointer border-t transition-colors hover:bg-tint/[0.03]", isOpen && "bg-tint/[0.03]")} style={{ borderColor: "var(--line)" }} onClick={() => setOpen(isOpen ? null : c.id)}>
                                            <td className="px-4 py-3">
                                                <div className="flex items-center gap-2.5">
                                                    <Dir size={14} style={{ color: ACCENT }} />
                                                    <div className="min-w-0">
                                                        <p className="truncate text-[13px] font-semibold text-fg">{c.customerName || c.customerNumber || "Web call"}</p>
                                                        {c.customerName && <p className="font-mono text-[11.5px]" style={{ color: "var(--text-3)" }}>{c.customerNumber}</p>}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 text-[12.5px]" style={{ color: "var(--text-2)" }}>{(c.assistantId && names.get(c.assistantId)) || "—"}</td>
                                            <td className="px-4 py-3 text-[12.5px]" style={{ color: "var(--text-2)" }}>{c.startedAt ? fmtDate(c.startedAt, true) : "—"}</td>
                                            <td className="px-4 py-3 font-mono text-[12.5px] text-fg">{dur(c.durationSeconds)}</td>
                                            <td className="px-4 py-3">
                                                {r ? (
                                                    <Badge tone={sentimentTone(r.sentiment, analysis.positive)} dot>
                                                        {r.is_voicemail ? "voicemail" : r.sentiment}
                                                    </Badge>
                                                ) : (
                                                    <span className="text-[12px]" style={{ color: "var(--text-4)" }}>{c.status === "ended" ? "pending" : c.status}</span>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 text-[12.5px] text-fg">{r?.lead_status ?? "—"}</td>
                                            <td className="px-4 py-3">
                                                <ChevronDown size={15} className="transition-transform" style={{ color: "var(--text-3)", transform: isOpen ? "rotate(180deg)" : "none" }} />
                                            </td>
                                        </tr>
                                        {isOpen && (
                                            <tr style={{ borderColor: "var(--line)" }}>
                                                <td colSpan={7} className="px-4 pb-5 pt-1">
                                                    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
                                                        <div className="glass-inset rounded-xl p-4">
                                                            <p className="sp-eyebrow mb-2">Transcript</p>
                                                            <pre className="sp-scroll max-h-72 overflow-auto whitespace-pre-wrap font-sans text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                                                                {c.transcript || "No transcript (the call may not have connected)."}
                                                            </pre>
                                                        </div>
                                                        <div className="space-y-3">
                                                            {c.recordingUrl && <audio controls preload="none" src={c.recordingUrl} className="w-full" />}
                                                            {r?.note && (
                                                                <div className="glass-inset rounded-xl p-3.5">
                                                                    <p className="sp-eyebrow mb-1">AI note</p>
                                                                    <p className="text-[12.5px] leading-relaxed text-fg">{r.note}</p>
                                                                </div>
                                                            )}
                                                            <div className="glass-inset space-y-1.5 rounded-xl p-3.5 text-[12px]">
                                                                {[
                                                                    ["Outcome", r?.call_outcome],
                                                                    ["Interest score", r?.interest_score != null ? `${r.interest_score}/100` : null],
                                                                    ["Next action", r?.next_action],
                                                                    ["Appointment", r?.appointment_time],
                                                                    ["Ended because", c.endedReason],
                                                                    ["Cost", c.cost != null ? `$${c.cost.toFixed(3)}` : null],
                                                                ].map(([k, v]) => (
                                                                    <div key={k} className="flex justify-between gap-3">
                                                                        <span style={{ color: "var(--text-3)" }}>{k}</span>
                                                                        <span className="text-right text-fg">{v || "—"}</span>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                            {r?.analysis_error && <Callout tone="red">{r.analysis_error}</Callout>}
                                                        </div>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                    <div className="px-4 pb-3"><Pager {...paged.pager} /></div>
                </div>
            )}
            <p className="text-[11.5px]" style={{ color: "var(--text-3)" }}>
                <Voicemail size={11} className="mr-1 inline" />
                Analysis usually lands within a minute of the call ending. Click a row for transcript, recording and the AI note.
            </p>
        </div>
    );
}
