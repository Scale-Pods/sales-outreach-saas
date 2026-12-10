/**
 * Our recommended voices, best first. They are looked up by name in the real Vapi voice library of
 * the workspace's account (so the id, preview and details always come from Vapi); a pick the account
 * doesn't have is simply skipped.
 *
 * Chosen for outbound / inbound phone calls: clear on a phone line, natural pacing, low latency.
 * Indian-English voices first, since most of our callers dial India; then strong US / UK voices.
 * To add one: provider = the Vapi voice provider id, name = a regex on the voice's name in Vapi.
 */
export type RecommendedVoice = { provider: string; name: RegExp; voiceId?: string; why: string; accent?: string };

export const RECOMMENDED_VOICES: RecommendedVoice[] = [
    { provider: "minimax", name: /friendly\s*anita/i, why: "Best for Indian English & Hinglish (female)", accent: "Indian" },
    { provider: "vapi", name: /^naina$/i, why: "Indian English, warm and friendly (female)", accent: "Indian" },
    { provider: "vapi", name: /^sagar$/i, why: "Indian English, clear and confident (male)", accent: "Indian" },
    { provider: "vapi", name: /^neha$/i, why: "Indian English (female)", accent: "Indian" },
    { provider: "vapi", name: /^rohan$/i, why: "Indian English (male)", accent: "Indian" },
    { provider: "vapi", name: /^elliot$/i, why: "Natural, calm sales voice (male)" },
    { provider: "vapi", name: /^savannah$/i, why: "Friendly American voice for outreach (female)" },
    { provider: "vapi", name: /^clara$/i, why: "Professional, great for support lines (female)" },
    { provider: "vapi", name: /^kai$/i, why: "Helpful, relaxed tone (male)" },
    { provider: "11labs", name: /^sarah\b/i, why: "ElevenLabs: very natural, soft and confident (female)" },
    { provider: "11labs", name: /^jessica\b/i, why: "ElevenLabs: upbeat and expressive (female)" },
    { provider: "11labs", name: /^brian\b/i, why: "ElevenLabs: deep, trustworthy (male)" },
    { provider: "cartesia", name: /indian|priya|aarti/i, why: "Cartesia: Indian accent, very low latency", accent: "Indian" },
    { provider: "openai", name: /^nova$/i, why: "OpenAI: bright and clear (female)" },
    { provider: "deepgram", name: /asteria/i, why: "Deepgram Aura: fast and clear (female)" },
];
