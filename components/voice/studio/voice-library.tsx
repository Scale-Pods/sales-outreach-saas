"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, Check, ChevronLeft, ChevronRight, Loader2, Pause, Play, Search, Star } from "lucide-react";
import { Badge, Button, Callout, Card, Field, Input, Select, Slider, toast } from "@/components/saas/ui";
import type { AgentConfig, AgentVoice } from "@/lib/voice/agents/agent";
import { api } from "@/lib/voice/agents/client";

const ACCENT = "#A78BFA";
const PAGE = 30;
type V = AgentVoice & { recommended?: string | null };
type Lib = { providers: { id: string; label: string }[]; total: number; voices: V[] };

/** Voice lists already loaded in this browser tab (per provider): switching tabs / filters is instant. */
const libCache = new Map<string, Promise<Lib>>();
function loadLib(provider: string) {
    let p = libCache.get(provider);
    if (!p) {
        p = api<Lib>(`/api/voice/voices?provider=${encodeURIComponent(provider)}`);
        p.catch(() => libCache.delete(provider)); // a failed load is retried next time
        libCache.set(provider, p);
    }
    return p;
}
const lc = (s?: string | null) => (s ?? "").toLowerCase();
const isIndian = (v: V) => /india|hindi|hinglish/i.test(`${v.accent ?? ""} ${v.language ?? ""} ${v.name} ${v.description ?? ""}`);

/** The real Vapi voice library: recommended picks first, every provider, instant filters, real audio previews. */
export function VoiceLibrary({ c, up }: { c: AgentConfig; up: (p: Partial<AgentConfig>) => void }) {
    const [provider, setProvider] = useState("recommended");
    const [f, setF] = useState({ gender: "", accent: "", language: "", q: "" });
    const [page, setPage] = useState(1);
    const [lib, setLib] = useState<Lib | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [playing, setPlaying] = useState<string | null>(null);
    const audio = useRef<HTMLAudioElement | null>(null);
    const wantsIndian = /hindi|hinglish|india/i.test(`${c.language} ${c.firstMessage}`) || /\b(namaste|ji|aap|kya|hai|hain)\b/i.test(c.firstMessage);

    useEffect(() => {
        let alive = true;
        setLoading(true);
        setError(null);
        loadLib(provider)
            .then((l) => alive && setLib(l))
            .catch((e) => alive && setError((e as Error).message))
            .finally(() => alive && setLoading(false));
        return () => {
            alive = false;
        };
    }, [provider]);
    // warm up the providers people open most, so their tab opens instantly
    useEffect(() => {
        const t = setTimeout(() => ["vapi", "11labs", "minimax", "cartesia"].forEach((p) => loadLib(p).catch(() => undefined)), 1500);
        return () => clearTimeout(t);
    }, []);
    useEffect(() => () => audio.current?.pause(), []);

    const all = useMemo(() => {
        const list = lib?.voices ?? [];
        // Hindi / Hinglish agents: Indian-accent voices first
        return wantsIndian ? [...list].sort((a, b) => Number(isIndian(b)) - Number(isIndian(a))) : list;
    }, [lib, wantsIndian]);
    const filtered = useMemo(() => {
        const q = f.q.trim().toLowerCase();
        return all.filter(
            (v) =>
                (!f.gender || lc(v.gender) === f.gender) &&
                (!f.accent || lc(v.accent) === lc(f.accent)) &&
                (!f.language || lc(v.language) === lc(f.language)) &&
                (!q || `${v.name} ${v.description ?? ""} ${v.accent ?? ""} ${v.language ?? ""} ${v.recommended ?? ""}`.toLowerCase().includes(q)),
        );
    }, [all, f]);
    // each filter lists only values that still give results with the other filters
    const facet = (k: "gender" | "accent" | "language") => {
        const rest = all.filter(
            (v) =>
                (k === "gender" || !f.gender || lc(v.gender) === f.gender) &&
                (k === "accent" || !f.accent || lc(v.accent) === lc(f.accent)) &&
                (k === "language" || !f.language || lc(v.language) === lc(f.language)),
        );
        return Array.from(new Set(rest.map((v) => (k === "gender" ? lc(v.gender) : v[k])).filter(Boolean) as string[])).sort();
    };
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
    const shown = filtered.slice((page - 1) * PAGE, page * PAGE);

    const play = (v: V) => {
        if (!v.previewUrl) return;
        const id = `${v.provider}:${v.voiceId}`;
        if (playing === id) {
            audio.current?.pause();
            return setPlaying(null);
        }
        audio.current?.pause();
        const a = new Audio(v.previewUrl);
        audio.current = a;
        a.onended = () => setPlaying(null);
        a.onerror = () => {
            setPlaying(null);
            toast("Couldn't play this sample", { description: "The provider's sample file didn't load. Pick the voice and press “Call me” in Deploy & test to hear it on a real call.", tone: "error" });
        };
        a.play().catch((e: Error) => {
            if (e?.name === "AbortError") return; // another sample started
            setPlaying(null);
        });
        setPlaying(id);
    };
    const setFilter = (p: Partial<typeof f>) => {
        setF((x) => ({ ...x, ...p }));
        setPage(1);
    };

    return (
        <div className="space-y-5">
            <Card
                title="Choose a voice"
                description="Start with our recommended voices, or browse the full Vapi library by provider. Press play to hear the real voice."
                icon={AudioLines}
                accent={ACCENT}
                actions={<Badge tone="violet">Selected: {c.voice.name} · {c.voice.provider}</Badge>}
            >
                <div className="mb-3 flex flex-wrap gap-1.5">
                    {(lib?.providers ?? [{ id: "recommended", label: "Recommended" }]).map((p) => (
                        <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                                setProvider(p.id);
                                setF({ gender: "", accent: "", language: "", q: "" });
                                setPage(1);
                            }}
                            className="h-8 rounded-full px-3 text-[12px] font-semibold transition-colors"
                            style={provider === p.id ? { color: "#fff", background: `${ACCENT}30`, border: `1px solid ${ACCENT}80` } : { color: "var(--text-3)", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.10)" }}
                        >
                            {p.id === "recommended" && <Star size={11} className="-mt-0.5 mr-1 inline" />}
                            {p.label}
                        </button>
                    ))}
                </div>
                <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
                    <div className="relative">
                        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-3)" }} />
                        <Input className="!pl-8" value={f.q} placeholder="Search name or style (warm, deep, calm…)" onChange={(e) => setFilter({ q: e.target.value })} />
                    </div>
                    <Select value={f.gender} onChange={(e) => setFilter({ gender: e.target.value })} options={[{ value: "", label: "Any gender" }, ...facet("gender").map((g) => ({ value: g, label: g[0].toUpperCase() + g.slice(1) }))]} />
                    <Select value={f.accent} onChange={(e) => setFilter({ accent: e.target.value })} options={[{ value: "", label: "Any accent" }, ...facet("accent")]} />
                    <Select value={f.language} onChange={(e) => setFilter({ language: e.target.value })} options={[{ value: "", label: "Any language" }, ...facet("language")]} />
                </div>

                {error ? (
                    <Callout tone="amber" title="Could not load voices">{error}</Callout>
                ) : (
                    <>
                        {loading && !lib?.voices.length && (
                                <p className="flex items-center justify-center gap-2 py-8 text-[13px]" style={{ color: "var(--text-3)" }}>
                                    <Loader2 size={14} className="animate-spin" /> Loading voices from Vapi… (only slow the first time)
                                </p>
                        )}
                        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" style={{ opacity: loading ? 0.55 : 1 }}>
                            {shown.map((v) => {
                                const sel = c.voice.provider === v.provider && c.voice.voiceId === v.voiceId;
                                const pick = () => up({ voice: { provider: v.provider, voiceId: v.voiceId, name: v.name, gender: v.gender ?? null, accent: v.accent ?? null, language: v.language ?? null, previewUrl: v.previewUrl ?? null, description: v.description ?? null } });
                                return (
                                    <div
                                        key={`${v.provider}:${v.voiceId}`}
                                        role="button"
                                        tabIndex={0}
                                        onClick={pick}
                                        onKeyDown={(e) => e.key === "Enter" && pick()}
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
                                            {playing === `${v.provider}:${v.voiceId}` ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
                                        </button>
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-[13.5px] font-semibold text-white">
                                                {v.name}
                                                {provider === "recommended" && <span className="ml-1.5 text-[10.5px] font-medium" style={{ color: "var(--text-3)" }}>{lib?.providers.find((p) => p.id === v.provider)?.label ?? v.provider}</span>}
                                            </p>
                                            {v.recommended && <p className="mt-0.5 truncate text-[11px] font-semibold" style={{ color: "#FCD34D" }}>★ {v.recommended}</p>}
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
                        {lib && !loading && filtered.length === 0 && (
                            <p className="py-6 text-center text-[13px]" style={{ color: "var(--text-3)" }}>
                                {all.length === 0 ? "This provider has no voices in your Vapi account." : "No voices match these filters."}
                            </p>
                        )}
                        {lib && filtered.length > 0 && (
                            <div className="mt-4 flex items-center justify-between text-[12px]" style={{ color: "var(--text-3)" }}>
                                <span>{filtered.length} voice{filtered.length === 1 ? "" : "s"}</span>
                                <div className="flex items-center gap-2" style={{ visibility: pages > 1 ? "visible" : "hidden" }}>
                                    <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page" />
                                    <span>
                                        {page} / {pages}
                                    </span>
                                    <Button size="sm" variant="ghost" icon={ChevronRight} disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page" />
                                </div>
                            </div>
                        )}
                    </>
                )}
                <p className="sp-hint mt-3">Vapi, ElevenLabs, Deepgram, OpenAI, Cartesia and Azure voices run on your Vapi credits. Some providers (e.g. Hume, MiniMax, Inworld) may need that provider&apos;s key added in Vapi → Integrations first. Voices without a play button have no sample from the provider; place a test call to hear them.</p>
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
