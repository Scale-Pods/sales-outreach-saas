/** Rules shared by the tracker, the collector and the developer portal. */

export const CONSENT_COOKIE = "sp_consent";
/** v2: analytics is now really used, so choices saved before it are asked again. */
export const CONSENT_PATTERN = /(?:^|;\s*)sp_consent=v2a([01])/;
export const VISITOR_COOKIE = "sp_vid";
export const SESSION_COOKIE = "sp_sid";
export const RETENTION_DAYS = 180;

const ID_LIKE = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[A-Za-z0-9_-]{20,}|.*(@|%40).*)$/i;

/** A page address with ids, tokens and e-mail addresses removed, so it can be grouped and holds no secrets. */
export function cleanPath(input: string): string {
    const parts = String(input || "/").split(/[?#]/)[0].split("/").filter(Boolean).slice(0, 8);
    const out: string[] = [];
    for (const [i, part] of parts.entries()) {
        const prev = parts[i - 1];
        const secret = prev === "chat" || prev === "invite" || out[i - 1] === ":id" && parts[i - 2] === "chat";
        // long plain words such as "third-party-disclosure" are page names, not ids
        const word = /^[a-z]+(-[a-z]+)*$/.test(part);
        out.push(secret || (!word && ID_LIKE.test(part)) ? ":id" : part.slice(0, 60));
    }
    return `/${out.join("/")}`;
}

/** A click label without addresses or long numbers. */
export function cleanLabel(input: string): string {
    return String(input || "")
        .replace(/\s+/g, " ")
        .replace(/\S+@\S+/g, "[email]")
        .replace(/\+?\d[\d\s().-]{5,}\d/g, "[number]")
        .trim()
        .slice(0, 60);
}
