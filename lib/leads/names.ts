/** Names as people type them into sheets, made fit to greet someone with. */
import { visibleText } from "./text";

const MAX_NAME = 200;
const HONORIFIC = /^(?:mr|mrs|ms|miss|mx|dr|prof|shri|smt|adv|capt|sir|madam)\.?\s+(?=\S)/i;
const SUFFIX = /^(?:jr|sr|ii|iii|iv|mba|phd|md|cpa|ca|cfa|pmp|esq|bcom|btech|mbbs)\.?$/i;

/** "RAHUL" and "rahul" become "Rahul"; names with their own capitals (McDonald, DeSouza) stay. */
export function tidyCase(name: string): string {
    const letters = name.replace(/[^\p{L}]/gu, "");
    if (!letters) return name;
    const upper = letters === letters.toUpperCase() && letters !== letters.toLowerCase();
    const lower = letters === letters.toLowerCase() && letters !== letters.toUpperCase();
    // "Rahul SHARMA": only the shouted word changes
    if (!lower && !upper) return name.replace(/\p{L}{4,}/gu, (w) => (w === w.toUpperCase() && w !== w.toLowerCase() ? w[0] + w.slice(1).toLowerCase() : w));
    if (upper && letters.length <= 3) return name;
    return name.toLowerCase().replace(/(^|[\s\-'’.])(\p{L})/gu, (_m, before: string, letter: string) => before + letter.toUpperCase());
}

/** One name field: no invisible marks, emoji, honorific or doubled spaces, and normal capitals. */
export function tidyName(raw: unknown): string {
    // no name is this long; it keeps a cell of notes from being searched over and over
    let s = visibleText(String(raw ?? "").slice(0, MAX_NAME))
        .replace(/[\p{Extended_Pictographic}\u{1f1e6}-\u{1f1ff}\ufe0f\u20e3]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
    s = s.replace(HONORIFIC, "").replace(HONORIFIC, "");
    return tidyCase(s).trim();
}

/**
 * Splits a full name into the name to greet with and the rest: "Mr. RAHUL SHARMA" → Rahul / Sharma,
 * "Sharma, Rahul" → Rahul / Sharma, "R. Naveen" → Naveen / R, "Naveen Kumar (ScalePods)" → Naveen / Kumar.
 */
export function splitName(raw: unknown): { first_name: string; last_name: string } {
    const text = visibleText(String(raw ?? "").slice(0, MAX_NAME));
    let s = text.replace(/\s*[([{][^)\]}]*[)\]}]\s*/g, " ").trim() || text;
    const comma = s.split(",").map((p) => p.trim()).filter(Boolean);
    if (comma.length === 2 && !comma[1].split(/\s+/).every((w) => SUFFIX.test(w)) && comma.every((p) => p.split(/\s+/).length <= 3)) s = `${comma[1]} ${comma[0]}`;
    else if (comma.length > 1) s = comma[0];
    s = tidyName(s);
    if (!s) return { first_name: "", last_name: "" };
    const words = s.split(" ");
    // South Indian style initials in front: greet with the name, not the initial
    let lead = 0;
    while (lead < words.length - 1 && /^\p{L}\.?$/u.test(words[lead])) lead++;
    if (words[lead].replace(/\./g, "").length < 2) lead = 0;
    const first = words[lead];
    return { first_name: first, last_name: [...words.slice(lead + 1), ...words.slice(0, lead)].join(" ") };
}
