/**
 * What a WhatsApp reply says, in the groups the analytics page and the alerts use. Pure, no model call:
 * lib/whatsapp/replies.ts asks the model and turns its answer into one of these.
 */
export const REPLY_GROUPS = ["booking", "positive", "question", "objection", "not_interested", "wrong_person", "opted_out", "ooo", "auto", "other"] as const;
export type ReplyGroup = (typeof REPLY_GROUPS)[number];
export const REPLY_LABEL: Record<ReplyGroup, string> = {
    booking: "Booking interest",
    positive: "Interested",
    question: "Asked a question",
    objection: "Raised a concern",
    not_interested: "Not interested",
    wrong_person: "Wrong person",
    opted_out: "Asked to stop",
    ooo: "Out of office",
    auto: "Automated reply",
    other: "Other",
};
/** Written by a phone or a company's system, not by the person. */
export const isAutomatic = (g: ReplyGroup) => g === "ooo" || g === "auto";
export const isPositive = (g: ReplyGroup) => g === "booking" || g === "positive";

/** What is kept on the message (channel_messages.meta.reply). */
export type SortedReply = { group: ReplyGroup; intent: string; confidence: number; urgency: number; model: string };

/** WhatsApp Business greeting and away messages, which the app sends by itself. */
const GREETING = /\b(?:thank(?:s| you)(?: so much| very much)? for (?:contacting|messaging|reaching out|getting in touch|your (?:message|enquiry|inquiry|interest)|writing)|welcome to [\w .&'-]{2,40}[!.,]|we(?:'ll| will| shall) (?:get back|respond|reply|revert|be in touch)|(?:our|one of our) (?:team|executive|agent|representative)s? will|how can we (?:help|assist) you|please (?:leave|share) your (?:name|query|message|details)|this is an? (?:auto|automated|automatic)|auto(?:mated|matic)?[- ]?(?:reply|response|message)|do not reply to this)\b/i;
const AWAY = /\b(?:(?:we(?:'re| are)|i(?:'m| am)) (?:currently |now )?(?:closed|unavailable|away|out of (?:the )?office|on (?:leave|vacation|holiday))|(?:our )?(?:business|working|office|opening) hours|out of (?:the )?office|currently (?:unavailable|closed|away)|will be back on)\b/i;

/** Whether a message looks like one WhatsApp Business sent by itself. `seconds` is how soon it came after ours. */
export function looksAutomatic(text: string, seconds: number | null = null): "ooo" | "auto" | null {
    const t = String(text || "").replace(/[’`]/g, "'");
    if (AWAY.test(t)) return "ooo";
    if (GREETING.test(t)) return "auto";
    // nobody reads a message and types two lines in three seconds
    return seconds !== null && seconds >= 0 && seconds <= 3 && t.trim().length > 60 ? "auto" : null;
}

const BOOKING = /\b(?:book(?:ing)?|schedul\w+|appointment|calend(?:ar|ly)|demo|call me|call (?:me )?back|callback|give me a call|ring me|(?:a|quick|short|phone|video|conference) call|let'?s (?:talk|meet|connect)|meet(?:ing)?|zoom|google meet|time ?slot|what time|when (?:can|are) (?:we|you)|free (?:at|on|this|tomorrow|today)|available (?:at|on|this|tomorrow|today))\b/i;
export const wantsToBook = (text: string) => BOOKING.test(String(text || ""));

/** From the classifier's answer to a group. */
export function groupOf(input: { intent: string; autoProb: number; text: string; seconds?: number | null }): ReplyGroup {
    const auto = looksAutomatic(input.text, input.seconds ?? null);
    if (auto) return auto;
    if (input.intent === "out_of_office") return "ooo";
    if (input.autoProb >= 0.75) return "auto";
    switch (input.intent) {
        case "meeting_booked":
            return "booking";
        case "interested":
            return wantsToBook(input.text) ? "booking" : "positive";
        case "question":
            return wantsToBook(input.text) ? "booking" : "question";
        case "objection":
        case "not_interested":
            return input.intent;
        case "unsubscribe":
            return "opted_out";
        case "wrong_person":
        case "no_longer_at_company":
            return "wrong_person";
        default:
            return "other";
    }
}

/**
 * One group per person from all they wrote: the last thing that says something about them. A greeting
 * from their phone, or an "ok", doesn't undo "yes, let's talk", and an opt-out always counts.
 */
export function personGroup(groups: ReplyGroup[]): ReplyGroup {
    if (groups.includes("opted_out")) return "opted_out";
    const human = groups.filter((g) => !isAutomatic(g));
    const telling = human.filter((g) => g !== "other");
    return telling[telling.length - 1] ?? human[human.length - 1] ?? groups[groups.length - 1] ?? "other";
}
