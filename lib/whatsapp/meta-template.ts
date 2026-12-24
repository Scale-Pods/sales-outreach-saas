/**
 * Meta's template format, in one place, read exactly as Meta returns it. The editor, the preview and
 * sending all ask here what a template contains, so none of them can quietly ignore a part of it.
 * No server imports: this file runs in the browser too.
 *
 * Format reference: developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
 */
export type RawMetaComponent = Record<string, any>;

export type MetaTemplateShape = {
    components: RawMetaComponent[] | null | undefined;
    category?: string | null;
    /** POSITIONAL ({{1}}) or NAMED ({{first_name}}); read from the text when Meta didn't say */
    parameterFormat?: string | null;
};

const upper = (v: unknown) => String(v ?? "").toUpperCase();
const list = (c: MetaTemplateShape["components"]) => (Array.isArray(c) ? c : []);
const words = (type: string) => type.toLowerCase().replace(/_/g, " ");

export const findComponent = (components: MetaTemplateShape["components"], type: string) => list(components).find((c) => upper(c?.type) === type);

export const buttonsOf = (components: MetaTemplateShape["components"]): RawMetaComponent[] => {
    const b = findComponent(components, "BUTTONS")?.buttons;
    return Array.isArray(b) ? b : [];
};

/** What's inside each {{…}} of a text, in order: ["1", "2"] or ["first_name"]. */
export const placeholders = (text: unknown): string[] => [...String(text ?? "").matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]);

export function usesNamedVariables(t: MetaTemplateShape): boolean {
    if (upper(t.parameterFormat) === "NAMED") return true;
    return list(t.components).some((c) => placeholders(c?.text).some((p) => !/^\d+$/.test(p)));
}

const EDITABLE_HEADERS = ["TEXT", "IMAGE", "VIDEO", "DOCUMENT"];
const EDITABLE_KEYS: Record<string, string[]> = {
    HEADER: ["type", "format", "text", "example"],
    BODY: ["type", "text", "example"],
    FOOTER: ["type", "text"],
    BUTTONS: ["type", "buttons"],
    QUICK_REPLY: ["type", "text"],
    URL: ["type", "text", "url", "example"],
    PHONE_NUMBER: ["type", "text", "phone_number"],
};
const extraKeys = (value: RawMetaComponent, kind: string) => Object.keys(value).filter((k) => !EDITABLE_KEYS[kind].includes(k));

/**
 * Why the app's editor can't edit a template without losing part of it. Meta replaces the whole
 * template on an edit, so anything the editor can't write back would be deleted. Empty means safe.
 */
export function editBlockers(t: MetaTemplateShape): string[] {
    const out = new Set<string>();
    if (upper(t.category) === "AUTHENTICATION") out.add("it's a passcode (authentication) template");
    if (usesNamedVariables(t)) out.add("it uses named variables, like {{first_name}}");
    for (const c of list(t.components)) {
        const type = upper(c?.type);
        if (!["HEADER", "BODY", "FOOTER", "BUTTONS"].includes(type)) {
            out.add(`it has a ${words(type)} section`);
            continue;
        }
        if (type === "HEADER") {
            const format = upper(c.format || "TEXT");
            if (!EDITABLE_HEADERS.includes(format)) out.add(`it has a ${words(format)} header`);
            else if (format === "TEXT" && placeholders(c.text).length) out.add("its header has a variable");
        }
        for (const k of extraKeys(c, type)) out.add(`it has a setting the editor can't keep (${words(k)})`);
    }
    for (const b of buttonsOf(t.components)) {
        const type = upper(b?.type);
        if (!["QUICK_REPLY", "URL", "PHONE_NUMBER"].includes(type)) {
            out.add(`it has a ${words(type)} button`);
            continue;
        }
        if (type === "URL" && placeholders(b.url).length) out.add("a link button has a variable");
        for (const k of extraKeys(b, type)) out.add(`it has a button setting the editor can't keep (${words(k)})`);
    }
    return [...out];
}

/** Buttons that need a value with every message, which the app can't fill yet. */
const BUTTONS_NEEDING_VALUES = ["COPY_CODE", "OTP", "MPM", "SPM", "ORDER_DETAILS", "PAYMENT_REQUEST"];
const SECTIONS_NEEDING_VALUES = ["CAROUSEL", "LIMITED_TIME_OFFER"];

/**
 * Why the app can't send a template yet: it needs something with each message beyond body values and
 * a saved header file. Meta refuses a send that leaves one out, so it is stopped here with a reason.
 */
export function sendBlockers(t: MetaTemplateShape): string[] {
    const out = new Set<string>();
    if (upper(t.category) === "AUTHENTICATION") out.add("it's a passcode (authentication) template");
    if (usesNamedVariables(t)) out.add("it uses named variables, like {{first_name}}");
    for (const c of list(t.components)) {
        const type = upper(c?.type);
        if (SECTIONS_NEEDING_VALUES.includes(type)) out.add(`it has a ${words(type)} section`);
        if (type !== "HEADER") continue;
        const format = upper(c.format || "TEXT");
        if (format === "LOCATION") out.add("it needs a location with each message");
        else if (!EDITABLE_HEADERS.includes(format)) out.add(`it has a ${words(format)} header`);
        else if (format === "TEXT" && placeholders(c.text).length) out.add("its header has a variable");
    }
    for (const b of buttonsOf(t.components)) {
        const type = upper(b?.type);
        if (BUTTONS_NEEDING_VALUES.includes(type)) out.add(`it has a ${words(type)} button`);
        else if (type === "URL" && placeholders(b.url).length) out.add("a link button has a variable");
    }
    return [...out];
}

/** "a, b and c" for a list of reasons. */
export const joinReasons = (reasons: string[]) => (reasons.length > 1 ? `${reasons.slice(0, -1).join(", ")} and ${reasons[reasons.length - 1]}` : (reasons[0] ?? ""));

/**
 * The order buttons go to Meta in, used by both the preview and the submission so they match. The
 * person's order is kept unless quick replies are split by other buttons, which Meta doesn't allow;
 * then the quick replies move to the top together.
 */
export function orderButtons<T extends { type: string }>(buttons: T[]): T[] {
    const at = buttons.map((b, i) => (b.type === "QUICK_REPLY" ? i : -1)).filter((i) => i >= 0);
    if (!at.length || at[at.length - 1] - at[0] === at.length - 1) return buttons;
    return [...buttons.filter((b) => b.type === "QUICK_REPLY"), ...buttons.filter((b) => b.type !== "QUICK_REPLY")];
}
