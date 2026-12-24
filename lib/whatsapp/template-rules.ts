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
export type HeaderFormat = "NONE" | "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT";
export type TemplateButton =
    | { type: "QUICK_REPLY"; text: string }
    | { type: "URL"; text: string; url: string }
    | { type: "PHONE_NUMBER"; text: string; phone_number: string };

export type TemplateDraft = {
    name: string;
    category: "MARKETING" | "UTILITY";
    language: string;
    headerFormat: HeaderFormat;
    headerText?: string;
    /** set once the media sample is uploaded */
    headerMediaHandle?: string | null;
    body: string;
    samples: string[];
    footer?: string;
    buttons: TemplateButton[];
    /** the workspace's other templates, to catch an exact duplicate before Meta does */
    existing?: { name: string; body: string; footer?: string | null }[];
};

export type Issue = { level: "error" | "warning" | "tip"; field: "name" | "header" | "body" | "samples" | "footer" | "buttons" | "category"; message: string; rule: RuleId };

const DOCS = "https://developers.facebook.com/documentation/business-messaging/whatsapp";
const FUNDAMENTALS = `${DOCS}/templates/overview`;
const COMPONENTS = `${DOCS}/templates/components`;
const REVIEW = `${DOCS}/templates/template-review/`;
const CATEGORIES = `${DOCS}/templates/template-categorization`;
const ERRORS = `${DOCS}/support/error-codes`;

/**
 * source is Meta's page for the rule, or:
 *   "estimate"  Meta has the rule but publishes no number, so the threshold is ours
 *   "app"       something this app needs or can't do yet, not a Meta rule
 *   "unconfirmed"  not found in Meta's documentation; never blocks
 */
export const RULES = {
    name_required: { level: "error", field: "name", source: FUNDAMENTALS },
    name_format: { level: "error", field: "name", source: FUNDAMENTALS },
    header_text_required: { level: "error", field: "header", source: "app" },
    header_length: { level: "error", field: "header", source: COMPONENTS },
    header_variable: { level: "error", field: "header", source: "app" },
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
    button_text_length: { level: "error", field: "buttons", source: COMPONENTS },
    button_url_length: { level: "error", field: "buttons", source: COMPONENTS },
    button_url_format: { level: "error", field: "buttons", source: "app" },
    button_phone_format: { level: "error", field: "buttons", source: COMPONENTS },
    category_promotional: { level: "tip", field: "category", source: CATEGORIES },
    category_opt_out: { level: "tip", field: "category", source: "app" },
} as const satisfies Record<string, { level: "error" | "warning" | "tip"; field: string; source: string }>;
export type RuleId = keyof typeof RULES;

export const LIMITS = { body: 1024, header: 60, footer: 60, buttonText: 25, buttons: 10, urlButtons: 2, phoneButtons: 1, url: 2000 } as const;

/** Header media Meta accepts for templates (Cloud API supported media types). */
export const MEDIA_RULES: Record<"IMAGE" | "VIDEO" | "DOCUMENT", { types: string[]; maxBytes: number; label: string; accept: string }> = {
    IMAGE: { types: ["image/jpeg", "image/png"], maxBytes: 5 * 1024 * 1024, label: "JPG or PNG, up to 5 MB", accept: "image/jpeg,image/png" },
    VIDEO: { types: ["video/mp4"], maxBytes: 16 * 1024 * 1024, label: "MP4, up to 16 MB", accept: "video/mp4" },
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

    const name = String(t.name || "").trim();
    if (!name) add("name_required", "Give the template a name.");
    else if (!/^[a-z0-9_]{1,512}$/.test(name)) add("name_format", "Use lowercase letters, numbers and _ only.");

    // header
    if (t.headerFormat === "TEXT") {
        const h = String(t.headerText || "");
        if (!h.trim()) add("header_text_required", "Write the header, or choose no header.");
        if (h.length > LIMITS.header) add("header_length", `The header can be ${LIMITS.header} characters at most.`);
        if (variablesIn(h).length) add("header_variable", "Header variables aren't supported here yet. Keep the header fixed and put personal details in the body.");
        if (/[*_~`]/.test(h)) add("header_formatting", "Headers can't have formatting marks (* _ ~ `).");
        if (/\n/.test(h) || /\p{Extended_Pictographic}/u.test(h)) add("header_emoji_or_break", "Meta may refuse a header with emoji or a line break.");
    } else if (t.headerFormat !== "NONE" && !t.headerMediaHandle) {
        add("header_media_required", `Upload a sample ${t.headerFormat.toLowerCase()} for the header.`);
    }

    // body
    const body = String(t.body || "");
    const footerText = String(t.footer || "");
    const trimmed = body.trim();
    if (!trimmed) add("body_required", "Write the message.");
    if (body.length > LIMITS.body) add("body_length", `The message can be ${LIMITS.body} characters at most (it's ${body.length}).`);
    const vars = variablesIn(body);
    const n = variableCount(body);
    if (n) {
        const missing = Array.from({ length: n }, (_, i) => i + 1).filter((k) => !vars.includes(k));
        if (missing.length) add("variables_in_order", `Variables must be numbered in order from {{1}}. Missing: ${missing.map((k) => `{{${k}}}`).join(", ")}.`);
        if (/^\{\{\s*\d+\s*\}\}/.test(trimmed) || /\{\{\s*\d+\s*\}\}$/.test(trimmed)) add("variables_at_edge", "Variables can't be at the very start or end of the message. Add words before and after.");
        else if (/\{\{\s*\d+\s*\}\}[.!?,;:]+$/.test(trimmed)) add("variable_before_punctuation", "The message ends right after a variable. Meta may count that as ending with a variable, so a closing line is safer.");
        const words = wordCount(body);
        if (words < vars.length) {
            add("more_variables_than_words", `This template has more variables than words, so Meta will refuse it as too many variables for its length. Add more fixed text.`);
        } else if (words < minWordsFor(n)) {
            add("few_words_per_variable", `Meta may say this has too many variables for its length. With ${n} variable${n === 1 ? "" : "s"}, about ${minWordsFor(n)} fixed words is safer (now ${words}).`);
        }
        const samples = t.samples ?? [];
        for (let i = 0; i < n; i++) {
            const v = String(samples[i] ?? "");
            if (!v.trim()) add("sample_required", `Add a sample for {{${i + 1}}} so Meta can review the template.`);
            else if (/[\n\t]| {4,}/.test(v)) add("sample_whitespace", `The sample for {{${i + 1}}} can't have line breaks, tabs or long runs of spaces.`);
        }
    }
    const loose = body.replace(VAR_RE, "");
    if (/\{\{|\}\}/.test(loose)) add("braces", "Some {{ or }} braces don't form a variable. Variables look like {{1}}, {{2}}.");
    if (/\n{3,}/.test(body)) add("blank_lines", "WhatsApp shows at most one empty line in a row.");
    if (t.existing?.some((e) => e.body.trim() === trimmed && (e.footer ?? "").trim() === footerText.trim() && e.name !== t.name)) {
        add("duplicate", "Another template already has this exact body and footer. Meta rejects duplicates, so change the wording.");
    }

    // footer
    const footer = footerText;
    if (footer.length > LIMITS.footer) add("footer_length", `The footer can be ${LIMITS.footer} characters at most.`);
    if (/\{\{/.test(footer)) add("footer_variable", "The footer can't have variables.");

    // buttons
    const b = t.buttons ?? [];
    if (b.length > LIMITS.buttons) add("buttons_total", `Up to ${LIMITS.buttons} buttons.`);
    if (b.filter((x) => x.type === "URL").length > LIMITS.urlButtons) add("buttons_url_count", "Up to 2 website buttons.");
    if (b.filter((x) => x.type === "PHONE_NUMBER").length > LIMITS.phoneButtons) add("buttons_phone_count", "Only 1 call button.");
    for (const x of b) {
        if (!x.text.trim()) add("button_text_required", "Every button needs its text.");
        if (x.text.length > LIMITS.buttonText) add("button_text_length", `Button text can be ${LIMITS.buttonText} characters at most.`);
        if (x.type === "URL" && x.url.length > LIMITS.url) add("button_url_length", `A link can be ${LIMITS.url} characters at most.`);
        if (x.type === "URL" && !/^https:\/\/[^\s{}]+$/.test(x.url)) add("button_url_format", "Website buttons need a full https:// address, without variables.");
        if (x.type === "PHONE_NUMBER" && !/^\+\d{7,15}$/.test(x.phone_number.replace(/[\s-]/g, ""))) add("button_phone_format", "Call buttons need the number with its country code, like +919876543210.");
    }

    // category
    if (t.category === "UTILITY" && PROMO.test(`${t.headerText ?? ""} ${body} ${footer}`)) {
        add("category_promotional", "This reads like marketing (offers, demos, introductions). Meta may move it to Marketing, which is priced differently.");
    }
    if (t.category === "MARKETING" && !/stop|opt.?out|unsubscribe/i.test(`${body} ${footer} ${b.map((x) => x.text).join(" ")}`)) {
        add("category_opt_out", "Tip: add a way to opt out, like a \"Stop\" quick reply or \"Reply STOP to opt out\" in the footer.");
    }
    return issues;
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
    return String(text || "").replace(VAR_RE, (_m, d) => values[Number(d) - 1] || `{{${d}}}`);
}
