"use client";

import { useEffect, useRef, useState } from "react";
import { AudioLines, Check, ChevronLeft, ChevronRight, Pause, Play, Search } from "lucide-react";
import { Badge, Button, Callout, Card, Field, Input, Select, Slider } from "@/components/saas/ui";
import type { AgentConfig, AgentVoice } from "@/lib/voice/agents/agent";
import { api } from "@/lib/voice/agents/client";

const ACCENT = "#A78BFA";
type Lib = {
    providers: { id: string; label: string }[];
    total: number;
    page: number;
    pages: number;
    voices: AgentVoice[];
    facets: { gender: string[]; accent: string[]; language: string[] };
};

/** The real Vapi voice library: every provider, filters for gender / accent / language, real audio previews. */
export function VoiceLibrary({ c, up }: { c: AgentConfig; up: (p: Partial<AgentConfig>) => void }) {
    const [provider, setProvider] = useState(c.voice.provider || "vapi");
    const [f, setF] = useState({ gender: "", accent: "", language: "", q: "", preview: false });
    const [page, setPage] = useState(1);
    const [lib, setLib] = useState<Lib | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [playing, setPlaying] = useState<string | null>(null);
    const audio = useRef<HTMLAudioElement | null>(null);

    useEffect(() => {
        const t = setTimeout(async () => {
            setLoading(true);
            try {
                const qs = new URLSearchParams({ provider, page: String(page), ...(f.gender && { gender: f.gender }), ...(f.accent && { accent: f.accent }), ...(f.language && { language: f.language }), ...(f.q && { q: f.q }), ...(f.preview && { preview: "1" }) });
                setLib(await api<Lib>(`/api/voice/voices?${qs}`));
                setError(null);
            } catch (e) {
                setError((e as Error).message);
            } finally {
                setLoading(false);
            }
        }, 250);
        return () => clearTimeout(t);
    }, [provider, page, f]);
    useEffect(() => () => audio.current?.pause(), []);

    const play = (v: AgentVoice) => {
        if (!v.previewUrl) return;
        if (playing === v.voiceId) {
            audio.current?.pause();
            return setPlaying(null);
        }
        audio.current?.pause();
        audio.current = new Audio(v.previewUrl);
        audio.current.onended = () => setPlaying(null);
        audio.current.play().catch(() => setPlaying(null));
        setPlaying(v.voiceId);
    };
    const setFilter = (p: Partial<typeof f>) => {
        setF((x) => ({ ...x, ...p }));
        setPage(1);
    };

    return (
        <div className="space-y-5">
            <Card
                title="Choose a voice"
                description="The full Vapi voice library — the same voices you see in the Vapi dashboard. Press play to hear the real voice."
                icon={AudioLines}
                accent={ACCENT}
                actions={<Badge tone="violet">Selected: {c.voice.name} · {c.voice.provider}</Badge>}
            >
                <div className="mb-3 flex flex-wrap gap-1.5">
                    {(lib?.providers ?? [{ id: provider, label: provider }]).map((p) => (
                        <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                                setProvider(p.id);
                                setF({ gender: "", accent: "", language: "", q: "", preview: false });
                                setPage(1);
                            }}
                            className="h-8 rounded-full px-3 text-[12px] font-semibold transition-colors"
                            style={provider === p.id ? { color: "#fff", background: `${ACCENT}30`, border: `1px solid ${ACCENT}80` } : { color: "var(--text-3)", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.10)" }}
                        >
                            {p.label}
                        </button>
                    ))}
                </div>
                <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
                    <div className="relative">
                        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-3)" }} />
                        <Input className="!pl-8" value={f.q} placeholder="Search name or style (warm, deep, calm…)" onChange={(e) => setFilter({ q: e.target.value })} />
                    </div>
                    <Select value={f.gender} onChange={(e) => setFilter({ gender: e.target.value })} options={[{ value: "", label: "Any gender" }, ...(lib?.facets.gender ?? []).map((g) => ({ value: g, label: g[0].toUpperCase() + g.slice(1) }))]} />
                    <Select value={f.accent} onChange={(e) => setFilter({ accent: e.target.value })} options={[{ value: "", label: "Any accent" }, ...(lib?.facets.accent ?? [])]} />
                    <Select value={f.language} onChange={(e) => setFilter({ language: e.target.value })} options={[{ value: "", label: "Any language" }, ...(lib?.facets.language ?? [])]} />
                </div>

                {error ? (
                    <Callout tone="amber" title="Could not load voices">{error}</Callout>
                ) : (
                    <>
                        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" style={{ opacity: loading ? 0.55 : 1 }}>
                            {(lib?.voices ?? []).map((v) => {
                                const sel = c.voice.provider === v.provider && c.voice.voiceId === v.voiceId;
                                return (
                                    <div
                                        key={v.voiceId}
                                        role="button"
                                        tabIndex={0}
                                        onClick={() => up({ voice: v })}
                                        onKeyDown={(e) => e.key === "Enter" && up({ voice: v })}
                                        className="glass glass-hover flex cursor-pointer items-start gap-3 rounded-2xl p-3.5"
                                        style={sel ? { borderColor: `${ACCENT}AA`, boxShadow: `0 0 0 3px ${ACCENT}26` } : undefined}
                                    >
                                        <button
                                            type="button"
                                            disabled={!v.previewUrl}
                                            aria-label={v.previewUrl ? `Preview ${v.name}` : "No preview available"}
                                            title={v.previewUrl ? "Play sample" : "No sample from this provider — place a test call to hear it"}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                play(v);
                                            }}
                                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white transition-transform enabled:hover:scale-105 disabled:opacity-30"
                                            style={{ background: `linear-gradient(135deg, ${ACCENT}, #6366F1)` }}
                                        >
                                            {playing === v.voiceId ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
                                        </button>
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-[13.5px] font-semibold text-white">{v.name}</p>
                                            <p className="truncate text-[11.5px]" style={{ color: "var(--text-3)" }}>
                                                {[v.gender && v.gender[0].toUpperCase() + v.gender.slice(1), v.accent, v.language].filter(Boolean).join(" · ") || "—"}
                                            </p>
                                            {v.description && <p className="mt-1 line-clamp-2 text-[11px] leading-snug" style={{ color: "var(--text-3)" }}>{v.description}</p>}
                                        </div>
                                        {sel && (
                                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white" style={{ background: ACCENT }}>
                                                <Check size={12} />
                                            </span>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        {lib && lib.voices.length === 0 && !loading && <p className="py-6 text-center text-[13px]" style={{ color: "var(--text-3)" }}>No voices match these filters.</p>}
                        {lib && lib.pages > 1 && (
                            <div className="mt-4 flex items-center justify-between text-[12px]" style={{ color: "var(--text-3)" }}>
                                <span>{lib.total} voices</span>
                                <div className="flex items-center gap-2">
                                    <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page" />
                                    <span>
                                        {lib.page} / {lib.pages}
                                    </span>
                                    <Button size="sm" variant="ghost" icon={ChevronRight} disabled={page >= lib.pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page" />
                                </div>
                            </div>
                        )}
                    </>
                )}
                <p className="sp-hint mt-3">Vapi, ElevenLabs, Deepgram, OpenAI, Cartesia and Azure voices run on your Vapi credits. Some providers (e.g. Hume, MiniMax, Inworld) may need that provider&apos;s key added in Vapi → Integrations first.</p>
            </Card>
            {c.voice.provider === "11labs" && (
                <Card title="Voice tuning" icon={AudioLines} accent={ACCENT}>
                    <Field label="Stability" hint="Lower = more expressive, higher = more consistent (ElevenLabs).">
                        <Slider value={c.stability} min={0} max={1} step={0.05} onChange={(v) => up({ stability: v })} format={(v) => v.toFixed(2)} />
                    </Field>
                </Card>
            )}
        </div>
    );
}
