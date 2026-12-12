/**
 * Rough running-cost estimates shown when a workspace connects its own keys (Vapi, Twilio, AI key).
 * They are ballpark figures for planning, not quotes: providers bill the customer directly and their
 * prices change. Keep the numbers here (one place) and update them when providers change pricing.
 * Last reviewed: 2026-12.
 */

/** USD per 1M tokens (input / output). */
export const AI_MODEL_PRICES: Record<string, { in: number; out: number; label: string; best: string }> = {
    "claude-opus-5-5": { in: 4, out: 20, label: "Claude Opus 5.5", best: "Most accurate Claude: long or mixed-language calls" },
    "claude-sonnet-5-5": { in: 2, out: 10, label: "Claude Sonnet 5.5", best: "Balanced: a good default for most teams" },
    "claude-haiku-5-5": { in: 0.1, out: 0.5, label: "Claude Haiku 5.5", best: "Cheapest Claude: short, simple calls at high volume" },
    "gpt-5": { in: 1.25, out: 10, label: "GPT-5", best: "Most accurate OpenAI model" },
    "gpt-5-mini": { in: 0.25, out: 2, label: "GPT-5 mini", best: "Balanced OpenAI option" },
    "gpt-4.1-mini": { in: 0.4, out: 1.6, label: "GPT-4.1 mini", best: "Low cost" },
    "gpt-4o-mini": { in: 0.15, out: 0.6, label: "GPT-4o mini", best: "Cheapest OpenAI: simple outcomes only" },
};

/** One answered call's analysis: instructions + transcript in, verdict + note (+ some reasoning) out. */
const ANALYSIS_TOKENS = { in: 4_000, out: 600 };

/** USD per analysed (answered) call for a model, or null when we have no price for it. */
export function analysisCostPerCall(model: string): number | null {
    const p = AI_MODEL_PRICES[model];
    if (!p) return null;
    return (ANALYSIS_TOKENS.in * p.in + ANALYSIS_TOKENS.out * p.out) / 1_000_000;
}

/** Vapi, all-in per connected minute (platform fee + transcriber + LLM + voice), low / high. */
export const VAPI_PER_MIN = { low: 0.08, high: 0.15 };

/** Twilio outbound per minute by destination, plus a number's monthly rent (US-number defaults). */
export const TWILIO_PER_MIN: { code: string; name: string; perMin: number }[] = [
    { code: "US", name: "United States / Canada", perMin: 0.014 },
    { code: "GB", name: "United Kingdom", perMin: 0.02 },
    { code: "IN", name: "India", perMin: 0.045 },
    { code: "AE", name: "UAE", perMin: 0.12 },
    { code: "AU", name: "Australia", perMin: 0.04 },
];
export const TWILIO_NUMBER_PER_MONTH = 1.15;

export const usd = (n: number) => (n < 0.01 ? `$${n.toFixed(4)}` : n < 1 ? `$${n.toFixed(3)}` : `$${n.toLocaleString("en-US", { maximumFractionDigits: n < 100 ? 2 : 0 })}`);
