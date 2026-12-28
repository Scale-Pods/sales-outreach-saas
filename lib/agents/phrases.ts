/**
 * Word matching shared by the WhatsApp reply rules, the alerts and the opt-out check. Pure.
 *
 * A rule word matches whole words only: "stop" must not match "stopped by", and "call" must not match
 * "technically". And asking us to stop is told apart from a sentence that only has "stop" in it.
 */

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** written without spaces between words, so a word can't be told by its edges */
const NO_WORD_GAPS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const WORD = "[\\p{L}\\p{M}\\p{N}]";

/** Whether `text` has this word or phrase on its own ("price" also finds "prices"). */
export function hasPhrase(text: string, phrase: string): boolean {
    const t = normalise(text);
    const p = normalise(phrase);
    if (!p) return false;
    // "?" and the like, and languages with no spaces
    if (!new RegExp(WORD, "u").test(p) || NO_WORD_GAPS.test(p)) return t.includes(p);
    return new RegExp(`(?<!${WORD})${escape(p)}(?:s|es)?(?!${WORD})`, "u").test(t);
}

export const hasAnyPhrase = (text: string, phrases: string[]) => phrases.some((p) => hasPhrase(text, p));

const normalise = (s: string) => String(s || "").toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();

/** A whole message that is only this. The first six are what the app has always taken. */
const ONLY = new Set(["stop", "unsubscribe", "opt out", "optout", "cancel", "stop promotions", "band karo", "बंद करो", "stop it", "stop this"]);

const ASKS: RegExp[] = [
    /^(?:please |pls |plz |kindly )+stop(?: it| this| now)?$/,
    /^stop(?: it| this| now)? (?:please|pls|plz)$/,
    /(?<![\p{L}])unsubscribe(?![\p{L}])/u,
    /\bopt me out\b|\bi(?: want to| would like to|'d like to)? opt(?: |-)?out\b|\bplease opt(?: |-)?out\b/,
    /\bremove (?:me|my (?:number|contact|name|details)|this number)\b/,
    /\btake me off\b/,
    /\bstop (?:(?:the|these|this|your|all(?: the| these| your)?) )?(?:messaging|messages?|msgs?|texting|texts|contacting|sending|spamming|spam|whatsapp(?:ing|s)?|calling|promotions?)\b/,
    // "don't message me before 10" sets a time, it isn't a goodbye
    /\b(?:do not|don't|dont|never) (?:ever )?(?:message|text|contact|whatsapp|msg|ping) (?:me|us|this number)\b(?! (?:before|after|until|till|on|at|during|in the|today|tomorrow|tonight))/,
    /\bno more (?:messages?|msgs?|texts?|promotions?|whatsapps?)\b/,
    /\bleave me alone\b/,
    // Hindi, in either script
    /\b(?:message|messages|msg|msgs) (?:mat|na|nahi|nahin) (?:bhejo|bhejna|bheje|bhejiye|karo|karna|kijiye)\b/,
    /\b(?:message|messages|msg|msgs)(?: bhejna| karna)? band (?:karo|karein|karen|kijiye|kar do)\b/,
    /\bmat bhejo\b/,
    /(?:मैसेज|मेसेज|संदेश)\s*(?:मत|न|ना)\s*(?:भेज|कर)/,
    /(?:मैसेज|मेसेज|संदेश)\S*\s*(?:भेजना\s*)?बंद\s*कर/,
    // Spanish
    /\bno me (?:escribas?|envíes?|envies?|mandes?) m[aá]s\b|\bdar(?:me)? de baja\b/,
];

/** Asking how it works, or saying they don't want to leave, isn't asking to stop. */
const NOT_ASKING = /^(?:how (?:do|can|to)|can i|could i|is there|what happens)\b|\b(?:don't|dont|do not|never) (?:want to )?(?:unsubscribe|opt out|remove me)\b/;

/** Whether this message asks us to stop messaging them. */
export function asksToStop(text: string): boolean {
    const t = normalise(text).replace(/[\s.!।]+$/u, "");
    if (!t) return false;
    if (ONLY.has(t)) return true;
    if (NOT_ASKING.test(t)) return false;
    return ASKS.some((re) => re.test(t));
}
