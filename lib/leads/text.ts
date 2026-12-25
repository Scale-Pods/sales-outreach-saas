/** Text as people see it. Kept apart from the phone rules, so a page can use it without loading them. */

const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** Invisible marks (added when a number is copied from WhatsApp or a contact card) and odd spaces out. */
export function visibleText(raw: unknown): string {
    return String(raw ?? "")
        .replace(INVISIBLE, "")
        .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ")
        .trim();
}
