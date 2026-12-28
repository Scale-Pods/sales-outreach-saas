/**
 * Picks the reply trigger for an inbound message. Used by the AI replies screen (to test the
 * triggers) and by the server when a WhatsApp message comes in, so both always agree.
 */
import { asksToStop, hasAnyPhrase } from "../agents/phrases";
import type { ReplyTrigger } from "./channels";

export const INTENT_HINTS: Record<string, string[]> = {
    // asking to stop is read by asksToStop() below, not by single words
    unsubscribe: [],
    ooo: ["out of office", "on leave", "vacation", "auto-reply", "back on"],
    meeting: ["call", "meeting", "demo", "schedule", "calendar", "slot", "available"],
    pricing: ["price", "pricing", "cost", "quote", "how much", "budget", "plan"],
    not_interested: ["not interested", "no thanks", "no thank you", "not a fit"],
    not_now: ["later", "next quarter", "next month", "not now", "busy right now"],
    objection: ["already use", "too expensive", "competitor", "not sure", "concern"],
    wrong_person: ["wrong person", "not the right", "reach out to", "contact my colleague"],
    question: ["how does", "can you", "does it", "what is", "?"],
    interested: ["interested", "sounds good", "tell me more", "yes", "great"],
};

/** Whether this message carries the words of an intent. */
export const saysIntent = (text: string, intent: string, words: string[] = INTENT_HINTS[intent] ?? []) =>
    intent === "unsubscribe" ? asksToStop(text) : hasAnyPhrase(text, words);

/** First enabled trigger, in the workspace's order, whose intent or keywords match the text. */
export function matchReplyTrigger(text: string, triggers: ReplyTrigger[] | undefined | null): ReplyTrigger | null {
    const lower = String(text || "").toLowerCase();
    for (const t of triggers ?? []) {
        if (!t?.enabled) continue;
        if (t.intent === "any") return t;
        if (t.intent === "keyword") {
            const kws = String(t.keywords || "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
            if (hasAnyPhrase(lower, kws)) return t;
            continue;
        }
        if (saysIntent(lower, t.intent)) return t;
    }
    return null;
}
