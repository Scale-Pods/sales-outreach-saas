/** Sorting a reply by its words alone: free, used when no model could be asked. Pure. */
import { INTENT_HINTS } from "@/lib/saas/reply-triggers";
import { hasAnyPhrase } from "@/lib/agents/phrases";
import type { NotificationCategoryKey } from "@/lib/email/notification-recipients";

export type ReplyAlertSubtype = "positive" | "callback" | "meeting" | "question" | "negative" | "ooo";

const POSITIVE = ["interested", "pricing"];
const NEGATIVE = ["not_interested", "wrong_person"];
const CALLBACK_HINTS = ["call me back", "call back", "callback", "give me a call", "ring me", "call tomorrow", "call later", "phone call"];
const MEETING_HINTS = ["book a", "schedule a", "meeting", "calendar", "calendly", "demo", "slot", "zoom", "google meet", "talk this week", "15 min", "30 min"];
const QUESTION_HINTS = ["?", "how does", "what is", "can you", "does it", "tell me more", "more info", "how much", "what's the"];

/**
 * Classifies an inbound WhatsApp reply into a notification category + specific subtype
 * (positive, callback, meeting, question, negative, ooo). Custom workspace keywords count as positive.
 */
export function classifyReply(
    text: string,
    keywords = "",
): { category: NotificationCategoryKey | null; subtype: ReplyAlertSubtype | null; matched: string | null } {
    const lower = String(text || "").toLowerCase();
    const custom = keywords.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
    const hit = custom.find((k) => lower.includes(k));
    if (hit) return { category: "positive", subtype: "positive", matched: hit };
    const has = (intent: string) => hasAnyPhrase(lower, (INTENT_HINTS[intent] ?? []).filter((k) => k !== "?"));
    if (NEGATIVE.some(has)) return { category: "negative", subtype: "negative", matched: null };
    if (has("ooo")) return { category: "ooo", subtype: "ooo", matched: null };
    if (CALLBACK_HINTS.some((k) => lower.includes(k))) return { category: "positive", subtype: "callback", matched: null };
    if (MEETING_HINTS.some((k) => lower.includes(k)) || has("meeting")) return { category: "positive", subtype: "meeting", matched: null };
    if (POSITIVE.some(has)) return { category: "positive", subtype: "positive", matched: null };
    if (QUESTION_HINTS.some((k) => lower.includes(k))) return { category: "all", subtype: "question", matched: null };
    return { category: null, subtype: null, matched: null };
}
