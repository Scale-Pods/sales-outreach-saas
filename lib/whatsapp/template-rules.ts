/**
 * Meta's WhatsApp template rules, checked as the template is written (shared by the builder in the
 * browser and the server before submitting), plus the helpers the builder uses for {{n}} variables.
 * No server imports here: this file runs in the browser too.
 *
 * Rules come from Meta's template docs and review guidance: body up to 1024 characters, header and
 * footer up to 60, variables numbered {{1}}..{{n}} in order with a sample each, no variable at the
 * very start or end, and enough words around variables (at least 3 words per variable plus one,
 * counting the variables). Meta also tends to flag a variable alone on its own line or two variables
 * with nothing between them; those are shown as warnings.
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
};

export type Issue = { level: "error" | "warning"; field: "name" | "header" | "body" | "samples" | "footer" | "buttons" | "category"; message: string };

export const LIMITS = { body: 1024, header: 60, footer: 60, buttonText: 25, buttons: 10, urlButtons: 2, phoneButtons: 1, url: 2000 } as const;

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

/** Words + variables needed for n variables (Meta: 3 per variable, plus one). */
export const minWordsFor = (n: number) => (n > 0 ? 3 * n + 1 : 0);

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
    const add = (level: Issue["level"], field: Issue["field"], message: string) => issues.push({ level, field, message });

    const name = String(t.name || "").trim();
    if (!name) add("error", "name", "Give the template a name.");
    else if (!/^[a-z0-9_]{1,512}$/.test(name)) add("error", "name", "Use lowercase letters, numbers and _ only.");

    // header
    if (t.headerFormat === "TEXT") {
        const h = String(t.headerText || "");
        if (!h.trim()) add("error", "header", "Write the header, or choose no header.");
        if (h.length > LIMITS.header) add("error", "header", `The header can be ${LIMITS.header} characters at most.`);
        if (variablesIn(h).length) add("error", "header", "Keep the header without variables; put personal details in the body.");
        if (/[\n*_~`]/.test(h) || /\p{Extended_Pictographic}/u.test(h)) add("error", "header", "Headers can't have line breaks, formatting or emoji.");
    } else if (t.headerFormat !== "NONE" && !t.headerMediaHandle) {
        add("error", "header", `Upload a sample ${t.headerFormat.toLowerCase()} for the header.`);
    }

    // body
    const body = String(t.body || "");
    const trimmed = body.trim();
    if (!trimmed) add("error", "body", "Write the message.");
    if (body.length > LIMITS.body) add("error", "body", `The message can be ${LIMITS.body} characters at most (it's ${body.length}).`);
    const vars = variablesIn(body);
    const n = variableCount(body);
    if (n) {
        const missing = Array.from({ length: n }, (_, i) => i + 1).filter((k) => !vars.includes(k));
        if (missing.length) add("error", "body", `Variables must be numbered in order from {{1}}. Missing: ${missing.map((k) => `{{${k}}}`).join(", ")}.`);
        if (/^\{\{\s*\d+\s*\}\}/.test(trimmed) || /\{\{\s*\d+\s*\}\}[.!?,;:]*$/.test(trimmed)) add("error", "body", "Variables can't be at the very start or end of the message. Add words before and after.");
        const total = wordCount(body) + vars.length;
        if (total < minWordsFor(vars.length)) {
            add("error", "body", `This template has too many variables for its length. With ${vars.length} variable${vars.length === 1 ? "" : "s"}, write at least ${minWordsFor(vars.length) - vars.length} words (now ${wordCount(body)}).`);
        }
        if (/^[ \t]*\{\{\s*\d+\s*\}\}[ \t]*[.,!?]?[ \t]*$/m.test(body)) add("warning", "body", "A variable alone on its own line is often rejected by Meta. Put it inside a sentence.");
        if (/\{\{\s*\d+\s*\}\}[\s,.\-:;]*\{\{\s*\d+\s*\}\}/.test(body)) add("warning", "body", "Two variables with no words between them are often rejected. Add a few words between them.");
        const samples = t.samples ?? [];
        for (let i = 0; i < n; i++) {
            const v = String(samples[i] ?? "");
            if (!v.trim()) add("error", "samples", `Add a sample for {{${i + 1}}} so Meta can review the template.`);
            else if (/[\n\t]| {4,}/.test(v)) add("error", "samples", `The sample for {{${i + 1}}} can't have line breaks, tabs or long runs of spaces.`);
        }
    }
    if (/\n{3,}/.test(body)) add("warning", "body", "More than one empty line in a row may be removed by WhatsApp.");

    // footer
    const footer = String(t.footer || "");
    if (footer.length > LIMITS.footer) add("error", "footer", `The footer can be ${LIMITS.footer} characters at most.`);
    if (variablesIn(footer).length) add("error", "footer", "The footer can't have variables.");

    // buttons
    const b = t.buttons ?? [];
    if (b.length > LIMITS.buttons) add("error", "buttons", `Up to ${LIMITS.buttons} buttons.`);
    if (b.filter((x) => x.type === "URL").length > LIMITS.urlButtons) add("error", "buttons", "Up to 2 website buttons.");
    if (b.filter((x) => x.type === "PHONE_NUMBER").length > LIMITS.phoneButtons) add("error", "buttons", "Only 1 call button.");
    for (const x of b) {
        if (!x.text.trim()) add("error", "buttons", "Every button needs its text.");
        if (x.text.length > LIMITS.buttonText) add("error", "buttons", `Button text can be ${LIMITS.buttonText} characters at most.`);
        if (x.type === "URL" && !/^https:\/\/[^\s{}]+$/.test(x.url)) add("error", "buttons", "Website buttons need a full https:// address, without variables.");
        if (x.type === "PHONE_NUMBER" && !/^\+\d{7,15}$/.test(x.phone_number.replace(/[\s-]/g, ""))) add("error", "buttons", "Call buttons need the number with its country code, like +919876543210.");
    }

    // category
    if (t.category === "UTILITY" && PROMO.test(`${t.headerText ?? ""} ${body} ${footer}`)) {
        add("warning", "category", "This reads like marketing (offers, demos, introductions). Meta will likely reject it as Utility or move it to Marketing.");
    }
    if (t.category === "MARKETING" && !/stop|opt.?out|unsubscribe/i.test(`${body} ${footer} ${b.map((x) => x.text).join(" ")}`)) {
        add("warning", "category", "Add a way to opt out, like a \"Stop\" quick reply or \"Reply STOP to opt out\" in the footer.");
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
