/**
 * A WhatsApp Business greeting or away message is not the person answering, so it stops nothing.
 * Careful the other way round: the words alone aren't enough (a person can write "we'll get back to
 * you"), so they also have to arrive right after our message, unless they say they are automatic.
 */
import { looksAutomatic } from "@/lib/whatsapp/reply-groups";

const SAYS_SO = /\b(?:this is an? (?:auto|automated|automatic)[- ]?(?:reply|response|message)|auto[- ]?reply|automated (?:reply|response|message)|automatic reply)\b/i;
const RIGHT_AFTER_SECONDS = 90;

export function isAutomaticMessage(text: string, secondsSinceOurs: number | null): boolean {
    if (SAYS_SO.test(String(text || ""))) return true;
    if (secondsSinceOurs === null || secondsSinceOurs < 0 || secondsSinceOurs > RIGHT_AFTER_SECONDS) return false;
    // a fast typist is not a phone: only the greeting and away wording counts, not speed alone
    return looksAutomatic(text, null) !== null;
}

/** Messages that say nothing: a thumbs-up on one of ours, or WhatsApp's own notices. */
export const isNotAReply = (messageType: string) => messageType === "reaction" || messageType === "system";
