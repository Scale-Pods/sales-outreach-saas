"use client";

import { useEffect, useMemo, useState } from "react";
import { AudioLines, Check, ChevronLeft, ChevronRight, ExternalLink, Loader2, RefreshCw, Search, Sparkles, Star } from "lucide-react";
import { Badge, Button, Callout, Card, Field, Input, Select, Slider } from "@/components/saas/ui";
import { PlanLock } from "./plan-lock";
import type { AgentConfig } from "@/lib/voice/agents/agent";

const ACCENT = "#8B5CF6";
const PAGE = 24;

type Option = { id: string; name: string; provider?: string; gender?: string; accent?: string | null; code?: string };
type Catalog = { voices: Option[]; llms: Option[]; languages: Option[] };

const lc = (s?: string | null) => (s ?? "").toLowerCase();
const cap = (s?: string | null) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const PROVIDERS: Record<string, string> = { elevenlabs: "ElevenLabs", cartesia: "Cartesia", sarvam: "Sarvam", smallestai: "Smallest AI", fish: "Fish Audio", soniox: "Soniox" };
const providerName = (p?: string) => (p ? PROVIDERS[lc(p)] ?? cap(p) : "");
const INDIAN_LANGUAGE = /^(hi|bn|ta|te|mr|gu|kn|ml|pa|or|as|ur)(-|$)/i;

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
    const [f, setF] = useState({ q: "", gender: "", accent: "", provider: "" });
    const [page, setPage] = useState(1);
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
        setPage(1);
        setLoading(true);
        setError("");
        fetchCatalog(languageId)
            .then(setCatalog)
            .catch((e) => setError((e as Error).message))
            .finally(() => setLoading(false));
    };

    const language = catalog?.languages.find((l) => l.id === languageId);
    const indian = !!language && INDIAN_LANGUAGE.test(language.code ?? "");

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
    const filtered = ranked.filter((v) => {
        const q = f.q.trim().toLowerCase();
        return (!f.gender || lc(v.gender) === f.gender) && (!f.accent || lc(v.accent) === f.accent) && (!f.provider || lc(v.provider) === f.provider) && (!q || `${v.name} ${v.accent ?? ""} ${v.provider ?? ""}`.toLowerCase().includes(q));
    });
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
    const shown = filtered.slice((page - 1) * PAGE, page * PAGE);
    const setFilter = (p: Partial<typeof f>) => {
        setF((x) => ({ ...x, ...p }));
        setPage(1);
    };

    const pickLanguage = (id: string) => {
        const l = catalog?.languages.find((x) => x.id === id);
        // the voice has to speak the language: choose again after a change
        set({ languageId: id, languageName: l?.name ?? "", voiceId: "", voiceName: "" });
        setPage(1);
    };
    const pickVoice = (v: Option) => set({ voiceId: v.id, voiceName: v.name });
    const pickModel = (m: Option | null) => !locked && set({ llmId: m?.id ?? "", llmName: m?.name ?? "" });

    /** A ready-made group: a language, the best voice for it and a fast model. */
    const quick = async (codes: string[], label: string) => {
        const l = catalog?.languages.find((x) => codes.includes(lc(x.code)));
        if (!l) return;
        setLoading(true);
        try {
            const b = await fetchCatalog(l.id);
            const isIn = INDIAN_LANGUAGE.test(l.code ?? "");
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

    const QUICK: { label: string; codes: string[] }[] = [
        { label: "English", codes: ["en"] },
        { label: "Hindi", codes: ["hi"] },
        { label: "Hinglish", codes: ["hi-en", "hinglish"] },
    ];
    const quickAvailable = QUICK.filter((q) => catalog?.languages.some((l) => q.codes.includes(lc(l.code))));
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
                                    {quickAvailable.map((q) => (
                                        <Button key={q.label} size="sm" variant="secondary" disabled={loading} onClick={() => quick(q.codes, q.label)}>
                                            {q.label}
                                        </Button>
                                    ))}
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
                            {filtered.length > 0 && (
                                <div className="mt-3 flex items-center justify-between text-[12px] text-fg-3">
                                    <span>
                                        {filtered.length} voice{filtered.length === 1 ? "" : "s"}
                                    </span>
                                    <div className="flex items-center gap-2" style={{ visibility: pages > 1 ? "visible" : "hidden" }}>
                                        <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page" />
                                        <span>
                                            {page} / {pages}
                                        </span>
                                        <Button size="sm" variant="ghost" icon={ChevronRight} disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page" />
                                    </div>
                                </div>
                            )}
                            <p className="sp-hint mt-2">
                                Dialnexa does not give other apps voice samples, so there is no play button here. To hear a voice, open the voice list in{" "}
                                <a className="inline-flex items-center gap-0.5 font-semibold text-fg underline" href="https://app.dialnexa.com" target="_blank" rel="noopener noreferrer">
                                    Dialnexa <ExternalLink size={11} />
                                </a>
                                , or press <b>Call me</b> on the last step to hear it on a real call.
                            </p>
                        </div>

                        <div>
                            <p className="mb-2 text-[13px] font-semibold text-fg">3. AI model</p>
                            {locked && (
                                <div className="mb-2">
                                    <PlanLock>Model and temperature settings are on paid plans. Your agent uses the recommended model.</PlanLock>
                                </div>
                            )}
                            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" style={{ opacity: locked ? 0.6 : 1 }}>
                                <ModelCard selected={!d.llmId} title="Dialnexa default" note="Let Dialnexa choose." disabled={locked} onClick={() => pickModel(null)} />
                                {catalog.llms.map((m) => {
                                    const n = modelNote(m);
                                    return <ModelCard key={m.id} selected={d.llmId === m.id} title={m.name} meta={providerName(m.provider)} tag={n?.tag} note={n?.why} disabled={locked} onClick={() => pickModel(m)} />;
                                })}
                            </div>
                        </div>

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
