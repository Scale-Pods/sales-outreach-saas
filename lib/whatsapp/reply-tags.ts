/**
 * The one tag a WhatsApp chat shows, from how its replies were already sorted (channel_messages.meta.reply)
 * and what a teammate chose. Pure: no database and no model call, so both sides and the tests use it.
 * Names follow the email Unibox.
 */
import { isAutomatic, personGroup, type ReplyGroup } from "./reply-groups";

export const REPLY_TAGS = ["interested", "meeting_booked", "question", "objection", "not_interested", "wrong_person", "unsubscribe", "out_of_office", "automated", "other"] as const;
export type ReplyTag = (typeof REPLY_TAGS)[number];

export const TAG_LABEL: Record<ReplyTag, string> = {
    interested: "Interested",
    meeting_booked: "Meeting Booked",
    question: "Question",
    objection: "Objection",
    not_interested: "Not Interested",
    wrong_person: "Wrong Person",
    unsubscribe: "Unsubscribe",
    out_of_office: "Out of Office",
    automated: "Automated",
    other: "Other",
};

/** What a teammate may choose. "Unsubscribe" only ever comes from the customer's own words. */
export const PICKABLE_TAGS = ["interested", "meeting_booked", "question", "objection", "not_interested", "wrong_person", "out_of_office", "automated", "other"] as const;

/** One of their messages, as it was sorted when it came in. */
export type SortedIn = { group: ReplyGroup; intent?: string | null; at: string };
export type ManualTag = { tag: ReplyTag; at: string };
/** "team": a teammate chose it. "replies": from what they wrote. "opt_out": they're on the blocklist. */
export type ChatTag = { tag: ReplyTag | null; by: "team" | "replies" | "opt_out" | null };

function tagOf(r: SortedIn): ReplyTag {
    switch (r.group) {
        case "booking":
            return r.intent === "meeting_booked" ? "meeting_booked" : "interested";
        case "positive":
            return "interested";
        case "opted_out":
            return "unsubscribe";
        case "ooo":
            return "out_of_office";
        case "auto":
            return "automated";
        default:
            return r.group;
    }
}

/** The tag the replies give, by the rule analytics counts people with: an "ok" or an away message doesn't undo "yes". */
export function autoTag(replies: SortedIn[]): ReplyTag | null {
    if (!replies.length) return null;
    const inOrder = [...replies].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const group = personGroup(inOrder.map((r) => r.group));
    const decider = inOrder.reverse().find((r) => r.group === group);
    return decider ? tagOf(decider) : null;
}

/** Whether a message says something about them, so it may replace a tag a teammate chose. */
const means = (g: ReplyGroup) => g === "opted_out" || (!isAutomatic(g) && g !== "other");

export function chatTag(input: { replies: SortedIn[]; manual?: ManualTag | null; optedOut?: boolean }): ChatTag {
    const { replies, manual } = input;
    if (input.optedOut) return { tag: "unsubscribe", by: "opt_out" };
    if (manual) {
        const since = replies.filter((r) => Date.parse(r.at) > Date.parse(manual.at));
        // their choice holds until the person writes something new that means something
        if (!since.some((r) => means(r.group))) return { tag: manual.tag, by: "team" };
        return { tag: autoTag(since), by: "replies" };
    }
    const tag = autoTag(replies);
    return { tag, by: tag ? "replies" : null };
}

/** The CRM status a tag stands for. The others say nothing about the pipeline. */
const CRM_OF: Partial<Record<ReplyTag, string>> = {
    interested: "interested",
    meeting_booked: "meeting_booked",
    not_interested: "not_interested",
    wrong_person: "wrong_person",
    unsubscribe: "unsubscribe",
};
const SAYS_NO = new Set(["not_interested", "wrong_person", "unsubscribe"]);

/**
 * The CRM status after a teammate changes a chat's tag, or null to leave it as it is. A tag that says
 * nothing about the pipeline only takes back what the old tag had set.
 */
export function crmStatusAfterTag(current: string | null | undefined, previous: ReplyTag | null, next: ReplyTag | null): string | null {
    const now = current || "lead";
    // a finished meeting or a won deal is an outcome: correcting a tag never undoes it
    if (now === "won" || now === "meeting_completed") return null;
    const to = next ? CRM_OF[next] : undefined;
    if (to) return to === now ? null : to;
    const before = previous ? CRM_OF[previous] : undefined;
    if (!before || before !== now) return null;
    // someone with a question is still interested
    if (next === "question" && !SAYS_NO.has(now)) return null;
    return "lead";
}
