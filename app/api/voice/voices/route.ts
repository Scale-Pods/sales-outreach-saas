import { HttpError, handle, requireWorkspace } from "@/lib/platform/api";
import { resolveVapiKey, vapi } from "@/lib/voice/vapi/server";

/**
 * Vapi's voice library (the same list as Vapi dashboard → Voices), per provider, with
 * filters for gender / accent / language / search and real audio previews.
 * Cached in memory for an hour per provider.
 */
const PROVIDERS = [
    { id: "vapi", label: "Vapi" },
    { id: "11labs", label: "ElevenLabs" },
    { id: "cartesia", label: "Cartesia" },
    { id: "deepgram", label: "Deepgram" },
    { id: "openai", label: "OpenAI" },
    { id: "azure", label: "Azure" },
    { id: "rime-ai", label: "Rime" },
    { id: "lmnt", label: "LMNT" },
    { id: "hume", label: "Hume" },
    { id: "minimax", label: "MiniMax" },
    { id: "inworld", label: "Inworld" },
] as const;

type Voice = { provider: string; voiceId: string; name: string; gender: string | null; accent: string | null; language: string | null; previewUrl: string | null; description: string | null };

const cache = new Map<string, { at: number; voices: Voice[] }>();
const TTL = 60 * 60 * 1000;

const cap = (s: unknown) => {
    const t = String(s ?? "").trim();
    return t ? t.replace(/\b\w/g, (m) => m.toUpperCase()) : null;
};

async function load(key: string, provider: string): Promise<Voice[]> {
    const hit = cache.get(provider);
    if (hit && Date.now() - hit.at < TTL) return hit.voices;
    const all: any[] = [];
    for (let page = 1; page <= 3; page++) {
        const batch = await vapi<any[]>(key, `/voice-library/${provider}`, { query: { limit: 1000, page } });
        if (!Array.isArray(batch) || !batch.length) break;
        all.push(...batch);
        if (batch.length < 1000) break;
    }
    const seen = new Set<string>();
    const voices = all
        .filter((v) => !v.isDeleted && (v.providerId || v.slug))
        .map((v) => ({
            provider,
            voiceId: String(v.providerId || v.slug),
            name: String(v.name || v.slug || "Voice"),
            gender: v.gender ? String(v.gender).toLowerCase() : null,
            accent: cap(v.accent),
            language: cap(v.language || v.languageCode),
            previewUrl: v.previewUrl || null,
            description: v.description ? String(v.description).slice(0, 220) : null,
        }))
        .filter((v) => (seen.has(v.voiceId) ? false : (seen.add(v.voiceId), true)))
        .sort((a, b) => Number(!!b.previewUrl) - Number(!!a.previewUrl) || a.name.localeCompare(b.name));
    cache.set(provider, { at: Date.now(), voices });
    return voices;
}

export const GET = handle(async (req) => {
    const s = await requireWorkspace();
    const q = new URL(req.url).searchParams;
    const provider = q.get("provider") || "vapi";
    if (!PROVIDERS.some((p) => p.id === provider)) throw new HttpError(400, "Unknown voice provider");
    const key = await resolveVapiKey(req, s);
    const voices = await load(key, provider);

    const gender = (q.get("gender") || "").toLowerCase();
    const accent = (q.get("accent") || "").toLowerCase();
    const language = (q.get("language") || "").toLowerCase();
    const search = (q.get("q") || "").toLowerCase().trim();
    // only voices you can actually listen to are offered
    const previewOnly = true;
    const filtered = voices.filter(
        (v) =>
            (!gender || v.gender === gender) &&
            (!accent || (v.accent ?? "").toLowerCase() === accent) &&
            (!language || (v.language ?? "").toLowerCase() === language) &&
            (!previewOnly || !!v.previewUrl) &&
            (!search || `${v.name} ${v.description ?? ""} ${v.accent ?? ""}`.toLowerCase().includes(search)),
    );
    const page = Math.max(1, Number(q.get("page") || 1));
    const size = 30;
    const facet = (k: "gender" | "accent" | "language") =>
        Array.from(new Set(voices.map((v) => v[k]).filter(Boolean) as string[])).sort().slice(0, 80);
    return {
        providers: PROVIDERS,
        provider,
        total: filtered.length,
        page,
        pages: Math.max(1, Math.ceil(filtered.length / size)),
        voices: filtered.slice((page - 1) * size, page * size),
        facets: { gender: facet("gender"), accent: facet("accent"), language: facet("language") },
    };
});
