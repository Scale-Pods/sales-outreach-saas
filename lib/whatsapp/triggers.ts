/**
 * Which reply trigger an inbound WhatsApp message fires.
 *
 * Step 1 is free: keyword triggers, and intent triggers whose hint words clearly match ("how much",
 * "unsubscribe", "out of office"). Generic hints like "yes", "?" or "call" match far too much on their
 * own, so a message that only hits those goes to step 2: the same small classifier the email Reply Agent
 * runs first (lib/email/reply-classifier, a decision model of a few hundred tokens, or free heuristics when
 * no model key is set). Its intent picks the first enabled trigger for that intent. If it isn't sure,
 * the weak match from step 1 still counts, so behaviour never gets worse than keyword matching alone.
 */
import { INTENT_HINTS, saysIntent } from "@/lib/saas/reply-triggers";
import { asksToStop, hasAnyPhrase as has } from "@/lib/agents/phrases";
import type { ReplyTrigger } from "@/lib/saas/channels";
import { classifyInboundReply, type InboundTriageResult, type TriageIntent } from "@/lib/email/reply-classifier";

const TRIAGE_TO_TRIGGER: Record<TriageIntent, string | null> = {
    interested: "interested",
    meeting_booked: "meeting",
    question: "question",
    objection: "objection",
    out_of_office: "ooo",
    not_interested: "not_interested",
    unsubscribe: "unsubscribe",
    wrong_person: "wrong_person",
    no_longer_at_company: "wrong_person",
    lead: null,
};

/** Hint words too common to decide on alone. */
const WEAK_HINTS = new Set(["?", "yes", "great", "plan", "available", "call", "later", "can you", "does it", "what is", "how does", "concern", "not sure", "budget", "schedule"]);

export type TriggerPick = {
    trigger: ReplyTrigger | null;
    via: "keyword" | "any" | "hint" | "classifier" | "weak_hint" | "none";
    intent: string | null;
    classifierTokens: number;
};

export async function pickTrigger(text: string, triggers: ReplyTrigger[] | null | undefined, opts: { workspaceId?: string; useClassifier?: boolean; /** the message was sorted already: don't ask the model twice */ triage?: InboundTriageResult | null } = {}): Promise<TriggerPick> {
    const lower = String(text || "").toLowerCase();
    const enabled = (triggers ?? []).filter((t) => t?.enabled);
    // asking to stop wins over everything else in the list, a catch-all rule included
    const stop = asksToStop(text) ? enabled.find((t) => t.intent === "unsubscribe") : undefined;
    if (stop) return { trigger: stop, via: "hint", intent: "unsubscribe", classifierTokens: 0 };
    // "not interested" contains "interested": a decline never counts as interest
    const declined = has(lower, INTENT_HINTS.not_interested ?? []);
    let weak: ReplyTrigger | null = null;
    let any: ReplyTrigger | null = null;
    for (const [i, t] of enabled.entries()) {
        if (t.intent === "any") {
            if (i === 0) return { trigger: t, via: "any", intent: "any", classifierTokens: 0 };
            any ??= t;
            continue;
        }
        if (t.intent === "keyword") {
            const kws = String(t.keywords || "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
            if (has(lower, kws)) return { trigger: t, via: "keyword", intent: "keyword", classifierTokens: 0 };
            continue;
        }
        if (declined && t.intent === "interested") continue;
        const hints = INTENT_HINTS[t.intent] ?? [];
        if (saysIntent(lower, t.intent, hints.filter((h) => !WEAK_HINTS.has(h)))) return { trigger: t, via: "hint", intent: t.intent, classifierTokens: 0 };
        if (!weak && has(lower, hints.filter((h) => WEAK_HINTS.has(h)))) weak = t;
    }

    const intentTriggers = enabled.filter((t) => t.intent !== "any" && t.intent !== "keyword");
    if (opts.useClassifier !== false && intentTriggers.length && lower.trim().length >= 2) {
        try {
            const triage = opts.triage ?? await classifyInboundReply({ workspaceId: opts.workspaceId, inboundBody: text });
            const mapped = TRIAGE_TO_TRIGGER[triage.crm_intent];
            if (mapped && triage.confidence >= 0.55) {
                // the classifier has no pricing intent: a pricing ask comes back as interest or a question
                const pricing = enabled.find((t) => t.intent === "pricing");
                const wantsPrice = (mapped === "interested" || mapped === "question") && pricing && has(lower, INTENT_HINTS.pricing.filter((h) => !WEAK_HINTS.has(h) || h === "budget"));
                const hit = wantsPrice ? pricing! : intentTriggers.find((t) => t.intent === mapped);
                if (hit) return { trigger: hit, via: "classifier", intent: hit.intent, classifierTokens: triage.input_tokens || 0 };
            }
            if (weak) return { trigger: weak, via: "weak_hint", intent: weak.intent, classifierTokens: triage.input_tokens || 0 };
            return { trigger: any, via: any ? "any" : "none", intent: any ? "any" : null, classifierTokens: triage.input_tokens || 0 };
        } catch {
            // fall through to the free result
        }
    }
    if (weak) return { trigger: weak, via: "weak_hint", intent: weak.intent, classifierTokens: 0 };
    return { trigger: any, via: any ? "any" : "none", intent: any ? "any" : null, classifierTokens: 0 };
}
