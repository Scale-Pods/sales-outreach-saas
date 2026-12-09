import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";
import { HttpError, handle, requireWorkspace } from "@/lib/platform/api";
import { resolveVapiKey, vapi } from "@/lib/voice/vapi/server";
import { RECOMMENDED_VOICES } from "@/lib/voice/vapi/recommended-voices";

/**
 * Vapi's voice library (the same list as Vapi dashboard → Voices).
 *
 *   GET ?provider=<id>      every voice of that provider (the browser filters / pages it, so filters are instant)
 *   GET ?provider=recommended   our picks across providers (best first), resolved from the real library
 *
 * Speed: each provider's list is cached per Vapi account in memory and in the Next data cache
 * (shared by every server instance, refreshed daily), so only the very first load calls Vapi.
 * The cache key is a hash of the account's key, so one workspace never sees another's custom voices.
 */
const PROVIDERS = [
    { id: "recommended", label: "Recommended" },
    { id: "vapi", label: "Vapi" },
    { id: "11labs", label: "ElevenLabs" },
    { id: "cartesia", label: "Cartesia" },
    { id: "minimax", label: "MiniMax" },
    { id: "deepgram", label: "Deepgram" },
    { id: "openai", label: "OpenAI" },
    { id: "azure", label: "Azure" },
    { id: "rime-ai", label: "Rime" },
    { id: "lmnt", label: "LMNT" },
    { id: "hume", label: "Hume" },
    { id: "inworld", label: "Inworld" },
] as const;

type Voice = {
    provider: string;
    voiceId: string;
    name: string;
    gender: string | null;
    accent: string | null;
    language: string | null;
    previewUrl: string | null;
    description: string | null;
    recommended?: string | null;
};

const TTL = 24 * 60 * 60; // seconds
const memory = new Map<string, { at: number; voices: Voice[] }>();

const cap = (s: unknown) => {
    const t = String(s ?? "").trim();
    return t ? t.replace(/\b\w/g, (m) => m.toUpperCase()) : null;
};

/** "en", "en-US", "hi-IN", "english" → "English", "Hindi"… so the language filter has one value per language. */
const names = (() => {
    try {
        return new Intl.DisplayNames(["en"], { type: "language" });
    } catch {
        return null;
    }
})();
function languageName(v: unknown): string | null {
    const raw = String(v ?? "").trim();
    if (!raw) return null;
    if (/^[a-z]{2,3}([-_][a-z0-9]{2,4})?$/i.test(raw) && names) {
        try {
            const base = raw.split(/[-_]/)[0].toLowerCase();
            const n = names.of(base);
            if (n && n.toLowerCase() !== base) return n;
        } catch {
            /* fall through */
        }
    }
    return cap(raw.toLowerCase());
}
function genderName(v: unknown): string | null {
    const g = String(v ?? "").trim().toLowerCase();
    if (!g) return null;
    if (/^(f|female|woman|feminine)$/.test(g)) return "female";
    if (/^(m|male|man|masculine)$/.test(g)) return "male";
    if (/neutral|non/.test(g)) return "neutral";
    return g;
}

async function fetchProvider(key: string, provider: string): Promise<Voice[]> {
    const all: any[] = [];
    for (let page = 1; page <= 5; page++) {
        const batch = await vapi<any[]>(key, `/voice-library/${provider}`, { query: { limit: 1000, page } });
        if (!Array.isArray(batch) || !batch.length) break;
        all.push(...batch);
        if (batch.length < 1000) break;
    }
    const seen = new Set<string>();
    return all
        .filter((v) => !v.isDeleted && (v.providerId || v.slug))
        .map((v) => ({
            provider,
            voiceId: String(v.providerId || v.slug),
            name: String(v.name || v.slug || "Voice").slice(0, 80),
            gender: genderName(v.gender),
            accent: cap(v.accent),
            language: languageName(v.language || v.languageCode),
            previewUrl: typeof v.previewUrl === "string" && /^https:\/\//.test(v.previewUrl) ? v.previewUrl : null,
            description: v.description ? String(v.description).slice(0, 160) : null,
        }))
        .filter((v) => (seen.has(v.voiceId) ? false : (seen.add(v.voiceId), true)))
        .sort((a, b) => Number(!!b.previewUrl) - Number(!!a.previewUrl) || a.name.localeCompare(b.name));
}

async function load(key: string, provider: string): Promise<Voice[]> {
    const account = createHash("sha256").update(key).digest("hex").slice(0, 24);
    const id = `${account}:${provider}`;
    const hit = memory.get(id);
    if (hit && Date.now() - hit.at < TTL * 1000) return hit.voices;
    const cached = unstable_cache(() => fetchProvider(key, provider), ["vapi-voice-library", id], { revalidate: TTL });
    const voices = await cached().catch(() => fetchProvider(key, provider));
    memory.set(id, { at: Date.now(), voices });
    return voices;
}

async function recommended(key: string): Promise<Voice[]> {
    const providers = [...new Set(RECOMMENDED_VOICES.map((r) => r.provider))];
    const libs = new Map<string, Voice[]>();
    await Promise.all(providers.map(async (p) => libs.set(p, await load(key, p).catch(() => []))));
    const out: Voice[] = [];
    for (const r of RECOMMENDED_VOICES) {
        const lib = libs.get(r.provider) ?? [];
        const match = lib.find((v) => (r.voiceId && v.voiceId === r.voiceId) || r.name.test(v.name));
        if (match && !out.some((o) => o.provider === match.provider && o.voiceId === match.voiceId)) out.push({ ...match, recommended: r.why, accent: match.accent ?? r.accent ?? null });
    }
    return out;
}

export const GET = handle(async (req) => {
    const s = await requireWorkspace();
    const q = new URL(req.url).searchParams;
    const provider = q.get("provider") || "recommended";
    if (!PROVIDERS.some((p) => p.id === provider)) throw new HttpError(400, "Unknown voice provider");
    const key = await resolveVapiKey(req, s);
    let voices: Voice[];
    try {
        voices = provider === "recommended" ? await recommended(key) : await load(key, provider);
    } catch (e) {
        const msg = (e as Error).message;
        // a provider Vapi doesn't list for this account is not an error for the user, just empty
        if (/404|not found|400|invalid/i.test(msg)) voices = [];
        else throw e;
    }
    return { providers: PROVIDERS, provider, total: voices.length, voices };
});
