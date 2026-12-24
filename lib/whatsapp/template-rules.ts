/**
 * WhatsApp template checks, run as the template is written (in the builder) and again on the server
 * before submitting, plus the helpers the builder uses for {{n}} variables. No server imports: this
 * file runs in the browser too.
 *
 * Every rule is listed once, in RULES below, with its level and where it comes from. Three levels, so
 * nothing here blocks a template Meta would accept:
 *   error    Meta documents it as a rejection reason or a hard limit (template review guide and
 *            template component limits): body over 1024 characters, header/footer over 60, button
 *            text over 25, more than 10 buttons / 2 website / 1 call; variables not in order, without
 *            a sample, or at the very start or end ("dangling parameters"); unmatched braces;
 *            body and footer copied from an existing template.
 *   warning  Meta refuses it but doesn't publish the exact limit: "too many variables relative to
 *            the message length". We estimate it (fewer than 5 words per variable, which matches
 *            what Meta's own builder flagged), so it never blocks.
 *   tip      Our advice, not a Meta rule: category wording and an opt-out line for marketing.
 */
import { placeholders, variableNames } from "./meta-template";

export type HeaderFormat = "NONE" | "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT" | "LOCATION";
export type TemplateCategory = "MARKETING" | "UTILITY" | "AUTHENTICATION";
/** Meta's template types this app builds. Authentication has one type of its own, the passcode. */
export type TemplateKind = "DEFAULT" | "LIMITED_TIME_OFFER" | "CALL_PERMISSION";
export type VariableType = "NUMBER" | "NAMED";
export type TemplateButton =
    | { type: "QUICK_REPLY"; text: string }
    /** `url` may end in {{1}}; `sample` is then a whole example link */
    | { type: "URL"; text: string; url: string; sample?: string }
    | { type: "PHONE_NUMBER"; text: string; phone_number: string }
    | { type: "COPY_CODE"; text: string; example: string }
    /** `activeDays`: how long the call button stays usable */
    | { type: "VOICE_CALL"; text: string; activeDays?: number }
    | { type: "FLOW"; text: string; flow_id: string };

export type AuthSettings = {
    securityRecommendation: boolean;
    expiryMinutes: number | null;
    otpType: "COPY_CODE" | "ONE_TAP" | "ZERO_TAP";
    buttonText: string;
    packageName: string;
    signatureHash: string;
    zeroTapAccepted: boolean;
};
export const DEFAULT_AUTH: AuthSettings = { securityRecommendation: true, expiryMinutes: 10, otpType: "COPY_CODE", buttonText: "Copy code", packageName: "", signatureHash: "", zeroTapAccepted: false };

export type TemplateDraft = {
    name: string;
    category: TemplateCategory;
    language: string;
    kind?: TemplateKind;
    /** {{1}} or {{first_name}} */
    variableType?: VariableType;
    headerFormat: HeaderFormat;
    headerText?: string;
    headerSample?: string;
    /** set once the media sample is uploaded */
    headerMediaHandle?: string | null;
    body: string;
    /** one per body variable, in the order of variableNames(body) */
    samples: string[];
    footer?: string;
    buttons: TemplateButton[];
    /** how long Meta keeps trying to deliver; unset means Meta's default */
    ttlSeconds?: number | null;
    offerText?: string;
    offerExpires?: boolean;
    auth?: AuthSettings;
    /** Meta's link tracking for website buttons; on unless switched off */
    linkTracking?: boolean;
    /** the workspace's other templates, to catch an exact duplicate before Meta does */
    existing?: { name: string; body: string; footer?: string | null }[];
};

export type Issue = { level: "error" | "warning" | "tip"; field: "name" | "header" | "body" | "samples" | "footer" | "buttons" | "category" | "offer" | "auth" | "ttl"; message: string; rule: RuleId };

const DOCS = "https://developers.facebook.com/documentation/business-messaging/whatsapp";
const FUNDAMENTALS = `${DOCS}/templates/overview`;
const COMPONENTS = `${DOCS}/templates/components`;
const REVIEW = `${DOCS}/templates/template-review/`;
const CATEGORIES = `${DOCS}/templates/template-categorization`;
const ERRORS = `${DOCS}/support/error-codes`;
const AUTH = `${DOCS}/templates/authentication-templates/authentication-templates`;
const ZERO_TAP = `${DOCS}/templates/authentication-templates/zero-tap-authentication-templates/`;
const OFFER = `${DOCS}/templates/marketing-templates/limited-time-offer-templates`;
const COUPON = `${DOCS}/templates/marketing-templates/coupon-templates`;
const CALLS = `${DOCS}/templates/marketing-templates/call-permission-request-message-template`;
const TTL = `${DOCS}/templates/time-to-live`;

/**
 * source is Meta's page for the rule, or:
 *   "estimate"  Meta has the rule but publishes no number, so the threshold is ours
 *   "app"       something this app needs or can't do yet, not a Meta rule
 *   "unconfirmed"  not found in Meta's documentation; never blocks
 *   "meta-editor"  what Meta's own editor in WhatsApp Manager does (screenshots, December 2026)
 */
export const RULES = {
    name_required: { level: "error", field: "name", source: FUNDAMENTALS },
    name_format: { level: "error", field: "name", source: FUNDAMENTALS },
    header_text_required: { level: "error", field: "header", source: "app" },
    header_length: { level: "error", field: "header", source: COMPONENTS },
    header_one_variable: { level: "error", field: "header", source: COMPONENTS },
    header_variable_format: { level: "error", field: "header", source: FUNDAMENTALS },
    header_sample_required: { level: "error", field: "header", source: FUNDAMENTALS },
    header_formatting: { level: "error", field: "header", source: COMPONENTS },
    header_emoji_or_break: { level: "warning", field: "header", source: "unconfirmed" },
    header_media_required: { level: "error", field: "header", source: COMPONENTS },
    body_required: { level: "error", field: "body", source: COMPONENTS },
    body_length: { level: "error", field: "body", source: COMPONENTS },
    variables_in_order: { level: "error", field: "body", source: REVIEW },
    variables_at_edge: { level: "error", field: "body", source: REVIEW },
    variable_before_punctuation: { level: "warning", field: "body", source: "estimate" },
    more_variables_than_words: { level: "error", field: "body", source: ERRORS },
    few_words_per_variable: { level: "warning", field: "body", source: "estimate" },
    braces: { level: "error", field: "body", source: REVIEW },
    named_variable_format: { level: "error", field: "body", source: FUNDAMENTALS },
    named_variable_once: { level: "error", field: "body", source: FUNDAMENTALS },
    blank_lines: { level: "tip", field: "body", source: "unconfirmed" },
    duplicate: { level: "error", field: "body", source: REVIEW },
    sample_required: { level: "error", field: "samples", source: FUNDAMENTALS },
    sample_whitespace: { level: "error", field: "samples", source: ERRORS },
    footer_length: { level: "error", field: "footer", source: COMPONENTS },
    footer_variable: { level: "error", field: "footer", source: COMPONENTS },
    buttons_total: { level: "error", field: "buttons", source: COMPONENTS },
    buttons_url_count: { level: "error", field: "buttons", source: COMPONENTS },
    buttons_phone_count: { level: "error", field: "buttons", source: COMPONENTS },
    button_text_required: { level: "error", field: "buttons", source: COMPONENTS },
    button_text_length: { level: "error", field: "buttons", source: "meta-editor" },
    button_text_api_length: { level: "warning", field: "buttons", source: COMPONENTS },
    button_call_days: { level: "error", field: "buttons", source: "meta-editor" },
    button_url_length: { level: "error", field: "buttons", source: COMPONENTS },
    button_url_format: { level: "error", field: "buttons", source: "app" },
    button_phone_format: { level: "error", field: "buttons", source: COMPONENTS },
    buttons_copy_count: { level: "error", field: "buttons", source: COMPONENTS },
    buttons_voice_count: { level: "warning", field: "buttons", source: "unconfirmed" },
    buttons_flow_count: { level: "warning", field: "buttons", source: "unconfirmed" },
    button_url_variable: { level: "error", field: "buttons", source: COMPONENTS },
    button_url_sample: { level: "error", field: "buttons", source: COMPONENTS },
    button_code_required: { level: "error", field: "buttons", source: COUPON },
    button_code_length: { level: "error", field: "buttons", source: COUPON },
    button_flow_id: { level: "error", field: "buttons", source: "app" },
    buttons_desktop: { level: "tip", field: "buttons", source: COMPONENTS },
    offer_marketing_only: { level: "error", field: "category", source: OFFER },
    offer_text: { level: "error", field: "offer", source: OFFER },
    offer_header: { level: "error", field: "header", source: OFFER },
    offer_footer: { level: "error", field: "footer", source: OFFER },
    offer_body_length: { level: "error", field: "body", source: OFFER },
    offer_code_length: { level: "error", field: "buttons", source: OFFER },
    offer_buttons: { level: "error", field: "buttons", source: OFFER },
    call_permission_buttons: { level: "error", field: "buttons", source: CALLS },
    auth_button_text: { level: "error", field: "auth", source: AUTH },
    auth_expiry: { level: "error", field: "auth", source: AUTH },
    auth_app: { level: "error", field: "auth", source: ZERO_TAP },
    auth_zero_tap_terms: { level: "error", field: "auth", source: ZERO_TAP },
    ttl_range: { level: "error", field: "ttl", source: TTL },
    category_promotional: { level: "tip", field: "category", source: CATEGORIES },
    category_opt_out: { level: "tip", field: "category", source: "app" },
} as const satisfies Record<string, { level: "error" | "warning" | "tip"; field: string; source: string }>;
export type RuleId = keyof typeof RULES;

export const LIMITS = { name: 512, body: 1024, header: 60, footer: 60, buttonText: 40, apiButtonText: 25, callDays: 30, buttons: 10, urlButtons: 2, phoneButtons: 1, copyButtons: 1, url: 2000, code: 20, offerText: 16, offerBody: 600, offerCode: 15, passcodeExpiry: 90 } as const;

/** Seconds Meta allows for message_send_ttl_seconds, by category (marketing only through its Marketing Messages API). */
export const TTL_RANGE: Record<TemplateCategory, [number, number]> = { AUTHENTICATION: [30, 900], UTILITY: [30, 43_200], MARKETING: [43_200, 2_592_000] };

/** Header media Meta accepts for templates (Cloud API supported media types). */
export const MEDIA_RULES: Record<"IMAGE" | "VIDEO" | "DOCUMENT", { types: string[]; maxBytes: number; label: string; accept: string }> = {
    IMAGE: { types: ["image/jpeg", "image/png"], maxBytes: 5 * 1024 * 1024, label: "JPG or PNG, up to 5 MB", accept: "image/jpeg,image/png" },
    VIDEO: { types: ["video/mp4", "video/3gpp"], maxBytes: 16 * 1024 * 1024, label: "MP4 or 3GP, up to 16 MB", accept: "video/mp4,video/3gpp" },
    DOCUMENT: { types: ["application/pdf"], maxBytes: 16 * 1024 * 1024, label: "PDF, up to 16 MB", accept: "application/pdf" },
};

const VAR_RE = /\{\{\s*(\d+)\s*\}\}/g;

/** Variable numbers in the order they appear, e.g. [1, 2, 2, 3]. */
export function variablesIn(text: string): number[] {
    return [...String(text || "").matchAll(VAR_RE)].map((m) => Number(m[1]));
}

export function variableCount(text: string): number {
    const v = variablesIn(text);
    return v.length ? Math.max(...v) : 0;
}

/** Words that aren't variables, as Meta counts them for the length check. */
export function wordCount(text: string): number {
    return String(text || "")
        .replace(VAR_RE, " ")
        .replace(/[*_~`]/g, " ")
        .split(/\s+/)
        .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Our estimate of the fixed words Meta wants around n variables (Meta publishes no number). */
export const minWordsFor = (n: number) => (n > 0 ? 5 * n : 0);

/** The next free variable number: the highest so far plus one. */
export const nextVariable = (text: string) => variableCount(text) + 1;

/**
 * Builder autofill: when the person has just typed "{{" at `caret`, replace it with the next "{{n}}"
 * and put the caret after it. Returns null when nothing should change.
 */
export function autofillVariable(text: string, caret: number): { text: string; caret: number } | null {
    if (caret < 2 || text.slice(caret - 2, caret) !== "{{") return null;
    if (/^\s*\d+\s*\}\}/.test(text.slice(caret))) return null; // already a variable
    const n = nextVariable(text.slice(0, caret - 2) + text.slice(caret));
    const insert = `{{${n}}}`;
    const out = text.slice(0, caret - 2) + insert + text.slice(caret);
    return { text: out, caret: caret - 2 + insert.length };
}

/** Renumbers variables to 1..n in order of first appearance (after deleting one, say). */
export function renumberVariables(text: string): { text: string; map: Record<number, number> } {
    const map: Record<number, number> = {};
    let next = 1;
    const out = String(text || "").replace(VAR_RE, (_m, d) => {
        const old = Number(d);
        if (!map[old]) map[old] = next++;
        return `{{${map[old]}}}`;
    });
    return { text: out, map };
}

const PROMO = /\b(offer|discount|sale|deal|% ?off|free trial|promo|coupon|buy now|shop|limited time|introduc|demo|book a call|special price|launch|new feature|upgrade)\b/i;

export function checkTemplate(t: TemplateDraft): Issue[] {
    const issues: Issue[] = [];
    const add = (rule: RuleId, message: string) => issues.push({ level: RULES[rule].level, field: RULES[rule].field, message, rule });
    const kind = t.kind ?? "DEFAULT";
    const named = t.variableType === "NAMED";

    const name = String(t.name || "").trim();
    if (!name) add("name_required", "Give the template a name.");
    else if (!/^[a-z0-9_]{1,512}$/.test(name)) add("name_format", "Use lowercase letters, numbers and _ only, up to 512 characters.");

    const ttl = t.ttlSeconds;
    if (ttl !== undefined && ttl !== null) {
        const [min, max] = TTL_RANGE[t.category];
        if (ttl < min || ttl > max) add("ttl_range", `For ${t.category.toLowerCase()} templates the validity period must be between ${duration(min)} and ${duration(max)}.`);
    }

    // a passcode template's wording is Meta's: only its options are checked
    if (t.category === "AUTHENTICATION") {
        const a = t.auth ?? DEFAULT_AUTH;
        if (a.buttonText.length > LIMITS.apiButtonText) add("auth_button_text", `Button text can be ${LIMITS.apiButtonText} characters at most.`);
        if (a.expiryMinutes !== null && (!Number.isInteger(a.expiryMinutes) || a.expiryMinutes < 1 || a.expiryMinutes > LIMITS.passcodeExpiry)) add("auth_expiry", `The code can expire after 1 to ${LIMITS.passcodeExpiry} minutes.`);
        if (a.otpType !== "COPY_CODE") {
            const pkg = a.packageName.trim();
            if (pkg.length > 224 || !/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(pkg)) add("auth_app", "Enter your Android app's package name, like com.company.app.");
            if (!/^[A-Za-z0-9+/=]{11}$/.test(a.signatureHash.trim())) add("auth_app", "The app signature hash is exactly 11 characters.");
        }
        if (a.otpType === "ZERO_TAP" && !a.zeroTapAccepted) add("auth_zero_tap_terms", "Zero-tap needs you to accept Meta's zero-tap terms.");
        return issues;
    }

    if (kind === "LIMITED_TIME_OFFER" && t.category !== "MARKETING") add("offer_marketing_only", "Limited-time offers can only be Marketing templates.");

    // header
    if (kind === "LIMITED_TIME_OFFER" && !["NONE", "IMAGE", "VIDEO"].includes(t.headerFormat)) add("offer_header", "A limited-time offer can only have an image or video header.");
    if (t.headerFormat === "TEXT") {
        const h = String(t.headerText || "");
        if (!h.trim()) add("header_text_required", "Write the header, or choose no header.");
        if (h.length > LIMITS.header) add("header_length", `The header can be ${LIMITS.header} characters at most.`);
        const vars = placeholders(h);
        if (vars.length > 1) add("header_one_variable", "The header can have one variable at most.");
        if (vars.length) {
            if (named ? !/^[a-z_]+$/.test(vars[0]) : vars[0] !== "1") add("header_variable_format", named ? "Name the header variable with lowercase letters and _ only." : "The header's variable is {{1}}.");
            if (!String(t.headerSample || "").trim()) add("header_sample_required", "Add a sample for the header variable.");
        }
        if (/[*~`]|(^|\s)_|_(\s|$)/.test(h.replace(/\{\{[^{}]*\}\}/g, ""))) add("header_formatting", "Headers can't have formatting marks (* _ ~ `).");
        if (/\n/.test(h) || /\p{Extended_Pictographic}/u.test(h)) add("header_emoji_or_break", "Meta may refuse a header with emoji or a line break.");
    } else if (t.headerFormat !== "NONE" && t.headerFormat !== "LOCATION" && !t.headerMediaHandle) {
        add("header_media_required", `Upload a sample ${t.headerFormat.toLowerCase()} for the header.`);
    }

    // body
    const body = String(t.body || "");
    const footerText = String(t.footer || "");
    const trimmed = body.trim();
    if (!trimmed) add("body_required", "Write the message.");
    const length = bodyLength(body);
    if (length > LIMITS.body) add("body_length", `The message can be ${LIMITS.body} characters at most (it's ${length}).`);
    else if (kind === "LIMITED_TIME_OFFER" && length > LIMITS.offerBody) add("offer_body_length", `A limited-time offer's message can be ${LIMITS.offerBody} characters at most.`);
    const found = placeholders(body);
    const names = variableNames(body, named);
    if (named) {
        const bad = found.find((v) => !/^[a-z_]+$/.test(v));
        if (bad !== undefined) add("named_variable_format", `Named variables use lowercase letters and _ only, like {{first_name}} ({{${bad}}} doesn't).`);
        const twice = found.find((v, i) => found.indexOf(v) !== i);
        if (twice !== undefined) add("named_variable_once", `Each named variable can be used once ({{${twice}}} appears twice).`);
    }
    if (names.length) {
        if (!named) {
            const vars = variablesIn(body);
            const missing = names.filter((k) => !vars.includes(Number(k)));
            if (missing.length) add("variables_in_order", `Variables must be numbered in order from {{1}}. Missing: ${missing.map((k) => `{{${k}}}`).join(", ")}.`);
        }
        const variable = named ? "[a-z_]+" : "\\d+";
        const atStart = new RegExp(`^\\{\\{\\s*${variable}\\s*\\}\\}`);
        const atEnd = new RegExp(`\\{\\{\\s*${variable}\\s*\\}\\}$`);
        const beforePunctuation = new RegExp(`\\{\\{\\s*${variable}\\s*\\}\\}[.!?,;:]+$`);
        if (atStart.test(trimmed) || atEnd.test(trimmed)) add("variables_at_edge", "Variables can't be at the very start or end of the message. Add words before and after.");
        else if (beforePunctuation.test(trimmed)) add("variable_before_punctuation", "The message ends right after a variable. Meta may count that as ending with a variable, so a closing line is safer.");
        const words = wordCount(body);
        if (words < found.length) {
            add("more_variables_than_words", `This template has more variables than words, so Meta will refuse it as too many variables for its length. Add more fixed text.`);
        } else if (words < minWordsFor(names.length)) {
            add("few_words_per_variable", `Meta may say this has too many variables for its length. With ${names.length} variable${names.length === 1 ? "" : "s"}, about ${minWordsFor(names.length)} fixed words is safer (now ${words}).`);
        }
        const samples = t.samples ?? [];
        names.forEach((n, i) => {
            const v = String(samples[i] ?? "");
            if (!v.trim()) add("sample_required", `Add a sample for {{${n}}} so Meta can review the template.`);
            else if (/[\n\t]| {4,}/.test(v)) add("sample_whitespace", `The sample for {{${n}}} can't have line breaks, tabs or long runs of spaces.`);
        });
    }
    const loose = body.replace(named ? /\{\{\s*[^{}]*?\s*\}\}/g : VAR_RE, "");
    if (/\{\{|\}\}/.test(loose)) add("braces", named ? "Some {{ or }} braces don't form a variable." : "Some {{ or }} braces don't form a variable. Numbered variables look like {{1}}, {{2}}. For names, set Type of variable to Name.");
    if (/\n{3,}/.test(body)) add("blank_lines", "WhatsApp shows at most one empty line in a row.");
    if (t.existing?.some((e) => e.body.trim() === trimmed && (e.footer ?? "").trim() === footerText.trim() && e.name !== t.name)) {
        add("duplicate", "Another template already has this exact body and footer. Meta rejects duplicates, so change the wording.");
    }

    // footer
    if (footerText.length > LIMITS.footer) add("footer_length", `The footer can be ${LIMITS.footer} characters at most.`);
    if (/\{\{/.test(footerText)) add("footer_variable", "The footer can't have variables.");
    if (kind === "LIMITED_TIME_OFFER") {
        if (footerText.trim()) add("offer_footer", "A limited-time offer can't have a footer.");
        const offer = String(t.offerText || "").trim();
        if (!offer) add("offer_text", "Write the offer heading.");
        else if (offer.length > LIMITS.offerText) add("offer_text", `The offer heading can be ${LIMITS.offerText} characters at most.`);
    }

    // buttons
    const b = t.buttons ?? [];
    const count = (type: TemplateButton["type"]) => b.filter((x) => x.type === type).length;
    if (kind === "CALL_PERMISSION" && b.length) add("call_permission_buttons", "A calling permission request can't have other buttons.");
    if (b.length > LIMITS.buttons) add("buttons_total", `Up to ${LIMITS.buttons} buttons.`);
    if (count("URL") > LIMITS.urlButtons) add("buttons_url_count", "Up to 2 website buttons.");
    if (count("PHONE_NUMBER") > LIMITS.phoneButtons) add("buttons_phone_count", "Only 1 call phone number button.");
    if (count("COPY_CODE") > LIMITS.copyButtons) add("buttons_copy_count", "Only 1 copy code button.");
    if (count("VOICE_CALL") > 1) add("buttons_voice_count", "Meta may allow only one Call on WhatsApp button.");
    if (count("FLOW") > 1) add("buttons_flow_count", "Meta may allow only one form button.");
    for (const x of b) {
        if (x.type !== "COPY_CODE" && !x.text.trim()) add("button_text_required", "Every button needs its text.");
        if (x.text.length > LIMITS.buttonText) add("button_text_length", `Button text can be ${LIMITS.buttonText} characters at most.`);
        else if (x.text.length > LIMITS.apiButtonText) add("button_text_api_length", `Meta's editor allows ${LIMITS.buttonText} characters, but its API pages say ${LIMITS.apiButtonText}. A shorter label is safer.`);
        if (x.type === "VOICE_CALL" && x.activeDays !== undefined && (!Number.isInteger(x.activeDays) || x.activeDays < 1 || x.activeDays > LIMITS.callDays)) add("button_call_days", `A call button can stay active for 1 to ${LIMITS.callDays} days.`);
        if (x.type === "URL") {
            if (x.url.length > LIMITS.url) add("button_url_length", `A link can be ${LIMITS.url} characters at most.`);
            const vars = placeholders(x.url);
            const base = x.url.replace(/\{\{1\}\}$/, "");
            if (!/^https:\/\/[^\s{}]+$/.test(base)) {
                if (vars.length) add("button_url_variable", "A link takes one variable, {{1}}, at the very end, after https://…");
                else add("button_url_format", "Website buttons need a full https:// address.");
            } else if (vars.length && !/^https:\/\/\S+$/.test(String(x.sample || "").trim())) {
                add("button_url_sample", "Add a whole example link for the button's variable, starting with https://.");
            }
        }
        if (x.type === "PHONE_NUMBER" && !/^\+\d{7,15}$/.test(x.phone_number.replace(/[\s-]/g, ""))) add("button_phone_format", "Call buttons need the number with its country code, like +919876543210.");
        if (x.type === "COPY_CODE") {
            const code = x.example.trim();
            if (!code) add("button_code_required", "Add an example coupon code.");
            else if (code.length > LIMITS.code) add("button_code_length", `The code can be ${LIMITS.code} characters at most.`);
            else if (kind === "LIMITED_TIME_OFFER" && code.length > LIMITS.offerCode) add("offer_code_length", `In a limited-time offer the code can be ${LIMITS.offerCode} characters at most.`);
        }
        if (x.type === "FLOW" && !/^\d+$/.test(x.flow_id.trim())) add("button_flow_id", "Enter the form's Flow ID from WhatsApp Manager (numbers only).");
        if (kind === "LIMITED_TIME_OFFER" && x.type !== "COPY_CODE" && x.type !== "URL") add("offer_buttons", "A limited-time offer takes a copy code button and a website button only.");
    }
    if (b.length >= 4 || (count("QUICK_REPLY") && count("QUICK_REPLY") < b.length)) add("buttons_desktop", "With this mix of buttons, people on WhatsApp desktop are asked to open the message on their phone.");

    // category
    if (t.category === "UTILITY" && PROMO.test(`${t.headerText ?? ""} ${body} ${footerText}`)) {
        add("category_promotional", "This reads like marketing (offers, demos, introductions). Meta may move it to Marketing, which is priced differently.");
    }
    if (t.category === "MARKETING" && kind === "DEFAULT" && !/stop|opt.?out|unsubscribe/i.test(`${body} ${footerText} ${b.map((x) => x.text).join(" ")}`)) {
        add("category_opt_out", "Tip: add a way to opt out, like a \"Stop\" quick reply or \"Reply STOP to opt out\" in the footer.");
    }
    return issues;
}

/**
 * The message's length as Meta's editor counts it against 1,024: each variable is one character
 * (its counter showed 634/1065 for a message with {{1}} to {{10}}).
 */
export function bodyLength(text: string): number {
    return String(text || "").replace(/\{\{\s*[^{}]*?\s*\}\}/g, "x").length;
}

/** 30 → "30 seconds", 43200 → "12 hours". */
export function duration(seconds: number): string {
    const [n, unit] = seconds % 86_400 === 0 ? [seconds / 86_400, "day"] : seconds % 3600 === 0 ? [seconds / 3600, "hour"] : seconds % 60 === 0 ? [seconds / 60, "minute"] : [seconds, "second"];
    return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** WhatsApp formatting for the live preview: *bold*, _italic_, ~strike~, ```mono```. Returns safe HTML. */
export function previewHtml(text: string): string {
    const esc = String(text || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    return esc
        .replace(/```([^`]+)```/g, "<code>$1</code>")
        .replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>")
        .replace(/(^|[\s(])_([^_\n]+)_/g, "$1<em>$2</em>")
        .replace(/~([^~\n]+)~/g, "<s>$1</s>")
        .replace(/\n/g, "<br>");
}

/** Fills {{n}} with values for a preview (unfilled ones stay as {{n}}). */
export function fillVariables(text: string, values: (string | undefined)[]): string {
    const names = variableNames(text, placeholders(text).some((p) => !/^\d+$/.test(p)));
    return String(text || "").replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (m, name) => values[names.indexOf(name)] || m);
}
