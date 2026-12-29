"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, Check, ExternalLink, Loader2, Pause, Play, RefreshCw, Search, Sparkles, Star } from "lucide-react";
import { Badge, Button, Callout, Card, Checkbox, Field, Input, Select, Slider } from "@/components/saas/ui";
import { Pager, usePaged } from "@/components/ui/pager";
import { PlanLock } from "./plan-lock";
import type { AgentConfig } from "@/lib/voice/agents/agent";

const ACCENT = "#8B5CF6";
const PAGE = 24;
const MODEL_PAGE = 9;

type Option = { id: string; name: string; provider?: string; gender?: string; accent?: string | null; code?: string; [k: string]: unknown };
type Catalog = { voices: Option[]; llms: Option[]; languages: Option[] };

const lc = (s?: string | null) => (s ?? "").toLowerCase();
const cap = (s?: string | null) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const PROVIDERS: Record<string, string> = { elevenlabs: "ElevenLabs", cartesia: "Cartesia", sarvam: "Sarvam", smallestai: "Smallest AI", fish: "Fish Audio", soniox: "Soniox" };
const providerName = (p?: string) => (p ? PROVIDERS[lc(p)] ?? cap(p) : "");
const INDIAN_LANGUAGE = /^(hi|bn|ta|te|mr|gu|kn|ml|pa|or|as|ur)(-|$)/i;

/** A sample of the voice, when Dialnexa sends one: a field named like a preview, or any link to an audio file. */
function previewOf(v: Option): string | null {
    const urls = Object.entries(v).filter(([, x]) => typeof x === "string" && /^https?:\/\//i.test(x as string)) as [string, string][];
    const named = urls.find(([k]) => /preview|sample|demo|audio|clip/i.test(k));
    return (named ?? urls.find(([, u]) => /\.(mp3|wav|ogg|m4a|aac)(\?|$)/i.test(u)))?.[1] ?? null;
}
const isIndianLanguage = (l: Option) => INDIAN_LANGUAGE.test(l.code ?? "") || /hindi|hinglish|tamil|telugu|bengali|marathi|gujarati|kannada|malayalam|punjabi|odia|urdu|assamese|indian/i.test(l.name);

/** Best-sounding providers first; for Indian languages the Indian-accent voices come before that. */
function voiceScore(v: Option, indian: boolean) {
    const rank = ["elevenlabs", "cartesia", "sarvam", "smallestai", "fish", "soniox"];
    const i = rank.indexOf(lc(v.provider));
    const bonus = indian && lc(v.provider) === "sarvam" ? 1.5 : 0;
    return (indian && lc(v.accent) === "indian" ? 10 : 0) + (i < 0 ? 0 : 6 - i) + bonus;
}

/** Fast, inexpensive models suit phone calls: they answer without long pauses. */
function modelNote(m: Option): { tag: string; why: string } | null {
    const n = lc(m.name);
    if (/mini|flash|lite|haiku|nano|small|instant|8b/.test(n)) return { tag: "Recommended", why: "Fast and low cost. Best for most calls." };
    if (/4\.1$|gpt-4o$|gpt-5|pro|sonnet|large|70b|opus/.test(n)) return { tag: "Best quality", why: "Handles harder conversations. Slower and costs more." };
    return null;
}

/** Language, voice and model of an agent that runs on Dialnexa, chosen in that order from the workspace's own account. */
export function DialnexaVoice({ c, up, locked }: { c: AgentConfig; up: (p: Partial<AgentConfig>) => void; locked: boolean }) {
    const d = c.dialnexa ?? {};
    const set = (p: NonNullable<AgentConfig["dialnexa"]>) => up({ dialnexa: { ...d, ...p } });
    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [f, setF] = useState({ q: "", gender: "", accent: "", provider: "", best: false, sort: "best" });
    const [mf, setMf] = useState({ q: "", provider: "", tag: "" });
    const [allQuick, setAllQuick] = useState(false);
    // one sample plays at a time
    const audio = useRef<HTMLAudioElement | null>(null);
    const [playing, setPlaying] = useState<string | null>(null);
    useEffect(() => () => audio.current?.pause(), []);
    const play = (v: Option) => {
        const url = previewOf(v);
        if (!url) return;
        if (playing === v.id) {
            audio.current?.pause();
            setPlaying(null);
            return;
        }
        audio.current?.pause();
        const a = new Audio(url);
        a.onended = () => setPlaying(null);
        a.onerror = () => setPlaying(null);
        audio.current = a;
        setPlaying(v.id);
        void a.play().catch(() => setPlaying(null));
    };
    const languageId = d.languageId ?? "";

    const fetchCatalog = (lang: string): Promise<Catalog> =>
        fetch(`/api/voice/dialnexa/catalog${lang ? `?language_id=${encodeURIComponent(lang)}` : ""}`, { cache: "no-store" }).then(async (r) => {
            const body = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(body.error || "Could not load the voices");
            return body as Catalog;
        });

    useEffect(() => {
        let alive = true;
        setLoading(true);
        setError("");
        fetchCatalog(languageId)
            .then((b) => alive && setCatalog((old) => ({ voices: b.voices, llms: b.llms.length ? b.llms : (old?.llms ?? []), languages: b.languages.length ? b.languages : (old?.languages ?? []) })))
            .catch((e) => alive && setError((e as Error).message))
            .finally(() => alive && setLoading(false));
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [languageId]);

    const reload = () => {
        setLoading(true);
        setError("");
        fetchCatalog(languageId)
            .then(setCatalog)
            .catch((e) => setError((e as Error).message))
            .finally(() => setLoading(false));
    };

    const language = catalog?.languages.find((l) => l.id === languageId);
    const indian = !!language && isIndianLanguage(language);

    const ranked = useMemo(() => [...(catalog?.voices ?? [])].sort((a, b) => voiceScore(b, indian) - voiceScore(a, indian) || a.name.localeCompare(b.name)), [catalog, indian]);
    // the two best voices of each gender are the recommended ones
    const recommended = useMemo(() => {
        const out = new Set<string>();
        for (const g of ["female", "male"]) ranked.filter((v) => lc(v.gender) === g).slice(0, 2).forEach((v) => out.add(v.id));
        return out;
    }, [ranked]);

    const facet = (k: "gender" | "accent" | "provider") => {
        const rest = ranked.filter((v) => (k === "gender" || !f.gender || lc(v.gender) === f.gender) && (k === "accent" || !f.accent || lc(v.accent) === f.accent) && (k === "provider" || !f.provider || lc(v.provider) === f.provider));
        return Array.from(new Set(rest.map((v) => lc(v[k])).filter(Boolean))).sort();
    };
    const filtered = useMemo(() => {
        const q = f.q.trim().toLowerCase();
        const list = ranked.filter((v) => (!f.gender || lc(v.gender) === f.gender) && (!f.accent || lc(v.accent) === f.accent) && (!f.provider || lc(v.provider) === f.provider) && (!f.best || recommended.has(v.id)) && (!q || `${v.name} ${v.accent ?? ""} ${v.provider ?? ""}`.toLowerCase().includes(q)));
        return f.sort === "name" ? [...list].sort((x, y) => x.name.localeCompare(y.name)) : list;
    }, [ranked, f, recommended]);
    const pagedVoices = usePaged(filtered, PAGE, `${f.q}|${f.gender}|${f.accent}|${f.provider}|${f.best}|${f.sort}|${languageId}`);
    const shown = pagedVoices.rows;
    const setFilter = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

    const pickLanguage = (id: string) => {
        const l = catalog?.languages.find((x) => x.id === id);
        // the voice has to speak the language: choose again after a change
        set({ languageId: id, languageName: l?.name ?? "", voiceId: "", voiceName: "" });
    };
    const pickVoice = (v: Option) => set({ voiceId: v.id, voiceName: v.name });
    const pickModel = (m: Option | null) => !locked && set({ llmId: m?.id ?? "", llmName: m?.name ?? "" });

    /** A ready-made group: a language, the best voice for it and a fast model. */
    const quick = async (codes: string[], label: string) => {
        const l = catalog?.languages.find((x) => codes.includes(x.id));
        if (!l) return;
        setLoading(true);
        try {
            const b = await fetchCatalog(l.id);
            const isIn = isIndianLanguage(l);
            const v = [...b.voices].sort((x, y) => voiceScore(y, isIn) - voiceScore(x, isIn))[0];
            const m = locked ? null : (catalog?.llms ?? []).find((x) => modelNote(x)?.tag === "Recommended") ?? null;
            set({ languageId: l.id, languageName: l.name, voiceId: v?.id ?? "", voiceName: v?.name ?? "", ...(m ? { llmId: m.id, llmName: m.name } : {}) });
            setCatalog((old) => ({ voices: b.voices, llms: old?.llms ?? b.llms, languages: old?.languages ?? b.languages }));
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setLoading(false);
        }
        void label;
    };

    // every language Dialnexa offers, the Indian ones first (Hinglish and English at the very front)
    const quickAvailable = useMemo(() => {
        const front = (l: Option) => (/hinglish|hi-en/i.test(`${l.name} ${l.code}`) ? 0 : lc(l.code) === "en" || /^english$/i.test(l.name) ? 1 : lc(l.code) === "hi" ? 2 : isIndianLanguage(l) ? 3 : 4);
        return [...(catalog?.languages ?? [])].sort((a, b) => front(a) - front(b) || a.name.localeCompare(b.name));
    }, [catalog]);
    const quickShown = allQuick ? quickAvailable : quickAvailable.slice(0, 10);
    const modelsFiltered = useMemo(() => {
        const q = mf.q.trim().toLowerCase();
        return (catalog?.llms ?? []).filter((m) => (!mf.provider || lc(m.provider) === mf.provider) && (!mf.tag || modelNote(m)?.tag === mf.tag) && (!q || `${m.name} ${m.provider ?? ""}`.toLowerCase().includes(q)));
    }, [catalog, mf]);
    const pagedModels = usePaged(modelsFiltered, MODEL_PAGE, `${mf.q}|${mf.provider}|${mf.tag}`);
    const chosenModel = catalog?.llms.find((m) => m.id === d.llmId);

    return (
        <div className="space-y-5">
            <Card
                title="Language, voice and model"
                description="Pick them in this order: the language decides which voices you can choose, and the model decides how the agent thinks. Leave a choice on the default if you are not sure."
                icon={AudioLines}
                accent={ACCENT}
                actions={
                    <Button size="sm" variant="ghost" icon={RefreshCw} onClick={reload}>
                        Refresh
                    </Button>
                }
            >
                {error && <Callout tone="amber">{error}</Callout>}
                {!catalog && loading && !error && (
                    <p className="flex items-center justify-center gap-2 py-8 text-[13px] text-fg-3">
                        <Loader2 size={14} className="animate-spin" /> Loading from your Dialnexa account… (only slow the first time)
                    </p>
                )}
                {catalog && (
                    <div className="space-y-4">
                        {quickAvailable.length > 0 && (
                            <div className="rounded-xl border border-tint/10 p-3">
                                <p className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-fg">
                                    <Sparkles size={13} /> Quick setup: language + best voice + fast model in one click
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    {quickShown.map((l) => (
                                        <Button key={l.id} size="sm" variant={d.languageId === l.id ? "primary" : "secondary"} disabled={loading} onClick={() => quick([l.id], l.name)}>
                                            {l.name}
                                        </Button>
                                    ))}
                                    {quickAvailable.length > 10 && (
                                        <Button size="sm" variant="ghost" onClick={() => setAllQuick((v) => !v)}>
                                            {allQuick ? "Show fewer" : `Show all ${quickAvailable.length} languages`}
                                        </Button>
                                    )}
                                </div>
                            </div>
                        )}

                        <div className="grid gap-4 md:grid-cols-2">
                            <Field label="1. Conversation language" hint="What the agent speaks. A Hinglish agent mixes Hindi and English.">
                                <Select value={languageId} onChange={(e) => pickLanguage(e.target.value)} options={[{ value: "", label: "Dialnexa default" }, ...catalog.languages.map((l) => ({ value: l.id, label: l.name }))]} aria-label="Conversation language" />
                            </Field>
                            <Field label="Temperature" hint={locked ? "Model settings are on paid plans." : "Lower = steadier answers, higher = more varied."}>
                                <Slider value={c.temperature} min={0} max={1} step={0.1} onChange={(v) => !locked && up({ temperature: v })} format={(v) => v.toFixed(1)} />
                            </Field>
                        </div>

                        <div>
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                <p className="text-[13px] font-semibold text-fg">2. Voice {language ? <span className="font-normal text-fg-3">· speaks {language.name}</span> : null}</p>
                                {d.voiceId ? (
                                    <Badge tone="violet">Selected: {d.voiceName || "voice"}</Badge>
                                ) : (
                                    <Badge tone="slate">Dialnexa default</Badge>
                                )}
                            </div>
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                                <Checkbox checked={f.best} onChange={(v) => setFilter({ best: v })} label="Recommended only" />
                                <div className="flex items-center gap-2 text-[12px] text-fg-3">
                                    Sort
                                    <Select value={f.sort} onChange={(e) => setFilter({ sort: e.target.value })} options={[{ value: "best", label: "Best first" }, { value: "name", label: "Name A–Z" }]} aria-label="Sort voices" />
                                    {(f.q || f.gender || f.accent || f.provider || f.best) && (
                                        <Button size="sm" variant="ghost" onClick={() => setF((x) => ({ ...x, q: "", gender: "", accent: "", provider: "", best: false }))}>
                                            Clear filters
                                        </Button>
                                    )}
                                </div>
                            </div>
                            <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
                                <div className="relative">
                                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
                                    <Input className="!pl-8" value={f.q} placeholder="Search by name" onChange={(e) => setFilter({ q: e.target.value })} />
                                </div>
                                <Select value={f.gender} onChange={(e) => setFilter({ gender: e.target.value })} options={[{ value: "", label: "Any gender" }, ...facet("gender").map((g) => ({ value: g, label: cap(g) }))]} aria-label="Gender" />
                                <Select value={f.accent} onChange={(e) => setFilter({ accent: e.target.value })} options={[{ value: "", label: "Any accent" }, ...facet("accent").map((a) => ({ value: a, label: cap(a) }))]} aria-label="Accent" />
                                <Select value={f.provider} onChange={(e) => setFilter({ provider: e.target.value })} options={[{ value: "", label: "Any provider" }, ...facet("provider").map((p) => ({ value: p, label: providerName(p) }))]} aria-label="Voice provider" />
                            </div>
                            <div style={{ opacity: loading ? 0.55 : 1 }} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                {shown.map((v) => {
                                    const sel = d.voiceId === v.id;
                                    return (
                                        <div
                                            key={v.id}
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => pickVoice(v)}
                                            onKeyDown={(e) => e.key === "Enter" && pickVoice(v)}
                                            className="glass glass-hover flex cursor-pointer items-start gap-3 rounded-2xl p-3.5"
                                            style={sel ? { borderColor: `${ACCENT}AA`, boxShadow: `0 0 0 3px ${ACCENT}26` } : undefined}
                                        >
                                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold text-white" style={{ background: ACCENT }}>
                                                {v.name.slice(0, 1).toUpperCase()}
                                            </span>
                                            <div className="min-w-0 flex-1">
                                                <p className="truncate text-[13.5px] font-semibold text-fg">{v.name}</p>
                                                {recommended.has(v.id) && (
                                                    <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] font-semibold" style={{ color: "rgb(var(--warning))" }}>
                                                        <Star size={10} /> Recommended{language ? ` for ${language.name}` : ""}
                                                    </p>
                                                )}
                                                <p className="truncate text-[11.5px] text-fg-3">{[cap(v.gender), cap(v.accent), providerName(v.provider)].filter(Boolean).join(" · ") || "—"}</p>
                                            </div>
                                            {previewOf(v) && (
                                                <button
                                                    type="button"
                                                    aria-label={playing === v.id ? `Stop ${v.name}` : `Listen to ${v.name}`}
                                                    onClick={(e) => (e.stopPropagation(), play(v))}
                                                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-tint/15 text-fg hover:bg-tint/10"
                                                >
                                                    {playing === v.id ? <Pause size={13} /> : <Play size={13} />}
                                                </button>
                                            )}
                                            {sel && (
                                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white" style={{ background: ACCENT }}>
                                                    <Check size={12} />
                                                </span>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                            {!loading && filtered.length === 0 && <p className="py-6 text-center text-[13px] text-fg-3">{ranked.length ? "No voices match these filters." : "Dialnexa lists no voices for this language."}</p>}
                            {filtered.length > 0 && <p className="mt-2 text-[12px] text-fg-3">{filtered.length} voice{filtered.length === 1 ? "" : "s"}{filtered.length !== ranked.length ? ` of ${ranked.length}` : ""}</p>}
                            <Pager {...pagedVoices.pager} />
                            <p className="sp-hint mt-2">
                                {shown.some((v) => previewOf(v))
                                    ? "Press the play button on a voice to hear a sample."
                                    : "Dialnexa did not send voice samples for these voices. To hear one, open the voice list in Dialnexa, or press Call me on the last step to hear it on a real call."}{" "}
                                <a className="inline-flex items-center gap-0.5 font-semibold text-fg underline" href="https://app.dialnexa.com" target="_blank" rel="noopener noreferrer">
                                    Dialnexa <ExternalLink size={11} />
                                </a>
                            </p>
                        </div>

                        <div>
                            <p className="mb-2 text-[13px] font-semibold text-fg">3. AI model</p>
                            {locked && (
                                <div className="mb-2">
                                    <PlanLock>Model and temperature settings are on paid plans. Your agent uses the recommended model.</PlanLock>
                                </div>
                            )}
                            <div className="mb-3 grid gap-2 sm:grid-cols-3" style={{ opacity: locked ? 0.6 : 1 }}>
                                <div className="relative">
                                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
                                    <Input className="!pl-8" value={mf.q} placeholder="Search models" onChange={(e) => setMf((x) => ({ ...x, q: e.target.value }))} />
                                </div>
                                <Select value={mf.provider} onChange={(e) => setMf((x) => ({ ...x, provider: e.target.value }))} options={[{ value: "", label: "Any provider" }, ...Array.from(new Set(catalog.llms.map((m) => lc(m.provider)).filter(Boolean))).sort().map((p) => ({ value: p, label: providerName(p) }))]} aria-label="Model provider" />
                                <Select value={mf.tag} onChange={(e) => setMf((x) => ({ ...x, tag: e.target.value }))} options={[{ value: "", label: "Any kind" }, { value: "Recommended", label: "Recommended (fast, low cost)" }, { value: "Best quality", label: "Best quality" }]} aria-label="Model kind" />
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" style={{ opacity: locked ? 0.6 : 1 }}>
                                {pagedModels.pager.page === 0 && !mf.q && !mf.provider && !mf.tag && <ModelCard selected={!d.llmId} title="Dialnexa default" note="Let Dialnexa choose." disabled={locked} onClick={() => pickModel(null)} />}
                                {pagedModels.rows.map((m) => {
                                    const n = modelNote(m);
                                    return <ModelCard key={m.id} selected={d.llmId === m.id} title={m.name} meta={providerName(m.provider)} tag={n?.tag} note={n?.why} disabled={locked} onClick={() => pickModel(m)} />;
                                })}
                            </div>
                            {modelsFiltered.length === 0 && <p className="py-4 text-center text-[13px] text-fg-3">No models match these filters.</p>}
                            <Pager {...pagedModels.pager} />
                        </div>

                        <Field label="Words to listen for (optional)" hint="Names, products or terms the agent should recognise well, separated by commas. Letters, numbers and spaces only.">
                            <Input value={d.boostedKeywords ?? ""} maxLength={600} placeholder="e.g. ScalePods, Acme Pro, Whitefield" onChange={(e) => set({ boostedKeywords: e.target.value })} />
                        </Field>

                        <div className="glass-inset rounded-xl px-3.5 py-3 text-[13px] text-fg">
                            <span className="text-fg-3">Your agent will use: </span>
                            {language?.name ?? "Dialnexa default language"} · {d.voiceName || "Dialnexa default voice"} · {chosenModel?.name ?? d.llmName ?? "Dialnexa default model"}
                        </div>
                    </div>
                )}
            </Card>
        </div>
    );
}

function ModelCard({ title, meta, tag, note, selected, disabled, onClick }: { title: string; meta?: string; tag?: string; note?: string; selected: boolean; disabled: boolean; onClick: () => void }) {
    return (
        <button
            type="button"
            disabled={disabled}
            onClick={onClick}
            className="glass glass-hover flex items-start gap-3 rounded-2xl p-3.5 text-left disabled:cursor-not-allowed"
            style={selected ? { borderColor: `${ACCENT}AA`, boxShadow: `0 0 0 3px ${ACCENT}26` } : undefined}
        >
            <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-semibold text-fg">{title}</p>
                {meta && <p className="truncate text-[11.5px] text-fg-3">{meta}</p>}
                {tag && (
                    <p className="mt-0.5 text-[11px] font-semibold" style={{ color: tag === "Recommended" ? "rgb(var(--warning))" : "var(--text-3)" }}>
                        {tag === "Recommended" ? "★ " : ""}
                        {tag}
                    </p>
                )}
                {note && <p className="mt-1 text-[11px] leading-snug text-fg-3">{note}</p>}
            </div>
            {selected && (
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white" style={{ background: ACCENT }}>
                    <Check size={12} />
                </span>
            )}
        </button>
    );
}
