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

const EDITABLE_HEADERS = ["TEXT", "IMAGE", "VIDEO", "DOCUMENT", "LOCATION"];
const EDITABLE_SECTIONS = ["HEADER", "BODY", "FOOTER", "BUTTONS", "LIMITED_TIME_OFFER", "CALL_PERMISSION_REQUEST"];
const EDITABLE_KEYS: Record<string, string[]> = {
    HEADER: ["type", "format", "text", "example"],
    BODY: ["type", "text", "example"],
    FOOTER: ["type", "text"],
    BUTTONS: ["type", "buttons"],
    LIMITED_TIME_OFFER: ["type", "limited_time_offer"],
    CALL_PERMISSION_REQUEST: ["type"],
    QUICK_REPLY: ["type", "text"],
    URL: ["type", "text", "url", "example"],
    PHONE_NUMBER: ["type", "text", "phone_number"],
    COPY_CODE: ["type", "text", "example"],
    VOICE_CALL: ["type", "text", "ttl_minutes"],
    FLOW: ["type", "text", "flow_id"],
};
const extraKeys = (value: RawMetaComponent, kind: string) => Object.keys(value).filter((k) => !EDITABLE_KEYS[kind].includes(k));

/**
 * Why the app's editor can't edit a template without losing part of it. Meta replaces the whole
 * template on an edit, so anything the editor can't write back would be deleted. Empty means safe.
 */
export function editBlockers(t: MetaTemplateShape): string[] {
    const out = new Set<string>();
    // Meta rewrites a passcode template when it stores it, so it can't be written back from its copy
    if (upper(t.category) === "AUTHENTICATION") out.add("it's a passcode (authentication) template");
    for (const c of list(t.components)) {
        const type = upper(c?.type);
        if (!EDITABLE_SECTIONS.includes(type)) {
            out.add(`it has a ${words(type)} section`);
            continue;
        }
        if (type === "HEADER") {
            const format = upper(c.format || "TEXT");
            if (!EDITABLE_HEADERS.includes(format)) out.add(`it has a ${words(format)} header`);
        }
        for (const k of extraKeys(c, type)) out.add(`it has a setting the editor can't keep (${words(k)})`);
    }
    for (const b of buttonsOf(t.components)) {
        const type = upper(b?.type);
        if (!["QUICK_REPLY", "URL", "PHONE_NUMBER", "COPY_CODE", "VOICE_CALL", "FLOW"].includes(type)) {
            out.add(`it has a ${words(type)} button`);
            continue;
        }
        for (const k of extraKeys(b, type)) out.add(`it has a button setting the editor can't keep (${words(k)})`);
    }
    return [...out];
}

/** Buttons that need something with each message which the app has no way to supply. */
const UNSENDABLE_BUTTONS = ["MPM", "SPM", "ORDER_DETAILS", "PAYMENT_REQUEST"];
const UNSENDABLE_SECTIONS = ["CAROUSEL"];
const SENDABLE_HEADERS = EDITABLE_HEADERS;

/**
 * Why the app can't send a template: it needs something with each message that the app can't supply.
 * Meta refuses a send that leaves one out, so it is stopped here with a reason.
 */
export function sendBlockers(t: MetaTemplateShape): string[] {
    const out = new Set<string>();
    for (const c of list(t.components)) {
        const type = upper(c?.type);
        if (UNSENDABLE_SECTIONS.includes(type)) out.add(`it has a ${words(type)} section`);
        if (type !== "HEADER") continue;
        const format = upper(c.format || "TEXT");
        if (!SENDABLE_HEADERS.includes(format)) out.add(`it has a ${words(format)} header`);
    }
    for (const b of buttonsOf(t.components)) {
        const type = upper(b?.type);
        if (UNSENDABLE_BUTTONS.includes(type)) out.add(`it has a ${words(type)} button`);
    }
    return [...out];
}

/** As sendBlockers, plus templates that make no sense in a campaign sent to many leads. */
export function campaignBlockers(t: MetaTemplateShape): string[] {
    const out = sendBlockers(t);
    if (upper(t.category) === "AUTHENTICATION") out.push("a passcode is made for one person at one moment, so it can't go out in a campaign");
    return out;
}

/** The variables of a text in the order their values are given: by number, or by first appearance when named. */
export function variableNames(text: unknown, named: boolean): string[] {
    const found = placeholders(text);
    if (named) return [...new Set(found)];
    const highest = found.reduce((m, p) => (/^\d+$/.test(p) ? Math.max(m, Number(p)) : m), 0);
    return Array.from({ length: highest }, (_, i) => String(i + 1));
}

export type SlotKind = "body" | "header" | "url" | "code" | "otp" | "latitude" | "longitude" | "place" | "address" | "expiry";
/** One value a send has to supply. A list of values is always given in slot order, body variables first. */
export type Slot = {
    /** stable name, also used to remember which lead column fills it */
    key: string;
    kind: SlotKind;
    /** what to call it on screen */
    label: string;
    /** the variable's name or number inside the text */
    name?: string;
    button?: number;
    optional?: boolean;
    sample?: string;
};

/**
 * A website button whose clicks are counted: Meta holds our own short address with a variable at the
 * end, and each message fills it with that person's own code (lib/whatsapp/clicks.ts). Nobody types
 * that value, so it isn't one of the template's slots.
 */
export const isTrackedUrl = (url: unknown) => /^https:\/\/[^/\s]+\/w\/\{\{\s*1\s*\}\}$/.test(String(url ?? ""));

/** The positions of the buttons whose clicks are counted. */
export const trackedButtons = (components: MetaTemplateShape["components"]): number[] =>
    buttonsOf(components).flatMap((b, i) => (upper(b?.type) === "URL" && isTrackedUrl(b.url) ? [i] : []));

export function templateSlots(t: MetaTemplateShape): Slot[] {
    if (upper(t.category) === "AUTHENTICATION") return [{ key: "otp", kind: "otp", label: "Passcode" }];
    const named = usesNamedVariables(t);
    const slots: Slot[] = [];
    const show = (name: string) => `{{${name}}}`;

    const body = findComponent(t.components, "BODY");
    const bodyExample = body?.example;
    variableNames(body?.text, named).forEach((name, i) => {
        const sample = named ? bodyExample?.body_text_named_params?.find((p: any) => p?.param_name === name)?.example : bodyExample?.body_text?.[0]?.[i];
        slots.push({ key: `body:${name}`, kind: "body", label: show(name), name, sample });
    });

    const header = findComponent(t.components, "HEADER");
    const format = upper(header?.format || (header ? "TEXT" : ""));
    if (format === "TEXT") {
        const [name] = placeholders(header!.text);
        if (name) {
            const sample = header!.example?.header_text_named_params?.[0]?.example ?? header!.example?.header_text?.[0];
            slots.push({ key: `header:${name}`, kind: "header", label: `Header ${show(name)}`, name, sample });
        }
    }

    buttonsOf(t.components).forEach((b, i) => {
        if (upper(b?.type) === "URL" && placeholders(b.url).length && !isTrackedUrl(b.url)) slots.push({ key: `url:${i}`, kind: "url", label: `Link ending for "${b.text}"`, button: i, sample: b.example?.[0] });
        if (upper(b?.type) === "COPY_CODE") slots.push({ key: `code:${i}`, kind: "code", label: "Coupon code", button: i, sample: Array.isArray(b.example) ? b.example[0] : b.example });
    });

    if (format === "LOCATION") {
        slots.push(
            { key: "latitude", kind: "latitude", label: "Latitude" },
            { key: "longitude", kind: "longitude", label: "Longitude" },
            { key: "place", kind: "place", label: "Place name", optional: true },
            { key: "address", kind: "address", label: "Address", optional: true },
        );
    }
    if (findComponent(t.components, "LIMITED_TIME_OFFER")?.limited_time_offer?.has_expiration) slots.push({ key: "expiry", kind: "expiry", label: "Offer ends (date and time)" });
    return slots;
}

/** The slots of a stored template row; without Meta's layout, only the body's variables are known. */
export function rowSlots(t: { components?: RawMetaComponent[] | null; category?: string | null; parameter_format?: string | null; body_text?: string | null } | null | undefined): Slot[] {
    if (!t) return [];
    return templateSlots({ components: t.components?.length ? t.components : [{ type: "BODY", text: t.body_text ?? "" }], category: t.category, parameterFormat: t.parameter_format });
}

/** Meta takes only the changing end of a link; a whole link typed or stored by a person is cut down to it. */
export function linkEnding(url: string, value: string): string {
    const prefix = url.slice(0, url.indexOf("{{"));
    const rest = value.startsWith(prefix) ? value.slice(prefix.length) : value;
    return /%[0-9a-f]{2}/i.test(rest) ? rest : encodeURI(rest);
}

/**
 * The `components` of a send, from one value per slot and, for a media header, the file to attach.
 * Returns what is missing instead when a value Meta requires wasn't given.
 */
export function sendComponents(t: MetaTemplateShape, values: string[], media?: RawMetaComponent | null, /** by button position: the code of a counted link */ tokens: Record<number, string> = {}): { components: RawMetaComponent[] } | { missing: string } {
    const slots = templateSlots(t);
    const named = usesNamedVariables(t);
    const value = new Map<string, string>();
    for (const [i, slot] of slots.entries()) {
        const v = String(values[i] ?? "").trim();
        // a text variable with nothing to say still goes out, as a dash, the way the app always has
        if (i >= values.length && !slot.optional) return { missing: `a value for ${slot.label}` };
        if (!v && !slot.optional && slot.kind !== "body") return { missing: `a value for ${slot.label}` };
        value.set(slot.key, v);
    }
    const text = (slot: Slot, max = 1000) => ({ type: "text", ...(named && slot.name ? { parameter_name: slot.name } : {}), text: (value.get(slot.key) || "-").slice(0, max) });
    const components: RawMetaComponent[] = [];

    const header = slots.find((s) => s.kind === "header");
    if (media) components.push({ type: "header", parameters: [media] });
    else if (header) components.push({ type: "header", parameters: [text(header, 60)] });
    else if (value.has("latitude")) {
        const [latitude, longitude] = [value.get("latitude")!, value.get("longitude")!];
        if (!(Math.abs(Number(latitude)) <= 90)) return { missing: "a latitude between -90 and 90" };
        if (!(Math.abs(Number(longitude)) <= 180)) return { missing: "a longitude between -180 and 180" };
        const location = { latitude, longitude, ...(value.get("place") ? { name: value.get("place") } : {}), ...(value.get("address") ? { address: value.get("address") } : {}) };
        components.push({ type: "header", parameters: [{ type: "location", location }] });
    }

    const otp = value.get("otp");
    if (otp !== undefined) {
        if (otp.length > 15) return { missing: "a passcode of 15 characters or fewer" };
        components.push({ type: "body", parameters: [{ type: "text", text: otp }] });
        components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: otp }] });
        return { components };
    }

    const body = slots.filter((s) => s.kind === "body");
    if (body.length) components.push({ type: "body", parameters: body.map((s) => text(s)) });

    if (value.has("expiry")) {
        const at = Date.parse(value.get("expiry")!);
        if (!Number.isFinite(at)) return { missing: "a date and time for the end of the offer" };
        components.push({ type: "limited_time_offer", parameters: [{ type: "limited_time_offer", limited_time_offer: { expiration_time_ms: at } }] });
    }

    const buttons = buttonsOf(t.components);
    for (const s of slots) {
        if (s.kind === "url") components.push({ type: "button", sub_type: "url", index: String(s.button), parameters: [{ type: "text", text: linkEnding(String(buttons[s.button!].url), value.get(s.key)!) }] });
        if (s.kind === "code") components.push({ type: "button", sub_type: "copy_code", index: String(s.button), parameters: [{ type: "coupon_code", coupon_code: value.get(s.key)! }] });
    }
    for (const i of trackedButtons(t.components)) {
        if (!tokens[i]) return { missing: "the link that counts clicks" };
        components.push({ type: "button", sub_type: "url", index: String(i), parameters: [{ type: "text", text: tokens[i] }] });
    }
    return { components };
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
