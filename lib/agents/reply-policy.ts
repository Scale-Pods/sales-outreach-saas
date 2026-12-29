/**
 * What both AI agents (WhatsApp and email) share so a real person is never left without an answer:
 * the message they get while a reply is left to the team, and what counts as a message that needs
 * no answer. Pure: no database, so the settings pages can use it too.
 */
import { isLowInformationReply } from "@/lib/email/reply-agent-guards";

/** Sent when the AI leaves a message to the team. The workspace can change it, or empty it to send nothing. */
export const DEFAULT_HOLDING_MESSAGE = "Thanks for your message. I've passed it to our team and someone will get back to you.";
export const HOLDING_MAX_CHARS = 500;

/** The workspace's own words; the standard ones until it saves any; "" when it chose to send nothing. */
export const holdingText = (saved: unknown): string => (typeof saved === "string" ? saved.trim().slice(0, HOLDING_MAX_CHARS) : DEFAULT_HOLDING_MESSAGE);

// chat-style acknowledgements the email check doesn't cover, like "ok thanks" or "great, thank you!"
const ACK =
    "(?:ok(?:ay)?|k|(?:thanks|thank\\s+you)(?:\\s+(?:a\\s+lot|so\\s+much|very\\s+much))?|thx|ty|great|cool|noted|sure|perfect|nice|done|awesome|got\\s+it|sounds\\s+good|will\\s+do|appreciate(?:d|\\s+it)|much\\s+appreciated)";
// emoji around the words don't change what they say
const GAP = "[\\s,.!\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\uFE0F]";
const SHORT_ACKS = new RegExp(`^${ACK}(?:${GAP}+${ACK})*${GAP}*$`, "iu");
// their name on its own line under a "Thanks,"
const SIGNED = /[,!.]?[ \t]*\n\s*\p{Lu}[\p{L}.'-]*(?:[ \t]+\p{Lu}[\p{L}.'-]*){0,2}\s*$/u;

const THANKS = /\b(?:thanks|thank\s+you|thx|ty)\b/i;

export const isShortAck = (text: string) => {
    const words = String(text || "").trim();
    const unsigned = words.replace(SIGNED, "");
    return isLowInformationReply(words) || SHORT_ACKS.test(words) || (unsigned !== words && THANKS.test(unsigned) && SHORT_ACKS.test(unsigned));
};

/** A question mark in the words themselves; the ones inside web addresses don't count. */
export const asksSomething = (text: string | null | undefined) => /[?？؟]/.test(String(text || "").replace(/\bhttps?:\/\/\S+/g, ""));

/**
 * "ok", "thanks" or a thumbs-up that closes a conversation. "sure" after we asked something is their
 * answer, and "?" means they are waiting: both are answered. A thank-you closes it either way.
 */
export const isClosingAck = (text: string, ourLast?: string | null) => isShortAck(text) && !asksSomething(text) && (THANKS.test(text) || !asksSomething(ourLast));
