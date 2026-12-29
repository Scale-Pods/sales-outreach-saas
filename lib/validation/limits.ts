/**
 * How long each kind of thing a person types may be, and what a name may contain.
 * Shared by the screens (maxLength) and the server (lib/validation/input.ts), so the two agree.
 *
 * The limits are roomy on purpose: nobody should meet one while typing normally, only when a whole
 * paragraph (or a script) lands in a box meant for a name. SQL safety does not rest on this file:
 * every query goes through Supabase's query builder or PostgREST with encoded/quoted values.
 */
export const MAX = {
    /** campaigns, agents, lists, templates, webhooks, API keys, workspaces */
    name: 150,
    personName: 200,
    title: 200,
    subject: 500,
    email: 254,
    /** one box holding several addresses */
    emailList: 4_000,
    phone: 40,
    url: 2_048,
    domain: 253,
    search: 200,
    timezone: 100,
    password: 72,
    secret: 8_000,
    label: 200,
    address: 500,
    note: 5_000,
    chat: 10_000,
    prompt: 20_000,
    /** typed or pasted message and e-mail text */
    message: 100_000,
    html: 200_000,
    /** anything not listed */
    other: 20_000,
} as const;

/** By the field's name in the request. Lower case, without "_". */
const BY_KEY: Record<string, number> = {
    name: MAX.personName,
    firstname: MAX.personName,
    lastname: MAX.personName,
    senderfirstname: MAX.personName,
    senderlastname: MAX.personName,
    fullname: MAX.personName,
    displayname: MAX.personName,
    fromname: MAX.personName,
    contactname: MAX.personName,
    legalname: MAX.personName,
    workspacename: MAX.personName,
    confirmname: MAX.personName,
    title: MAX.title,
    jobtitle: MAX.title,
    company: MAX.title,
    companyname: MAX.title,
    category: MAX.label,
    label: MAX.label,
    labels: MAX.label,
    listtag: MAX.label,
    tags: MAX.label,
    subject: MAX.subject,
    subjecttemplate: MAX.subject,
    email: MAX.email,
    contactemail: MAX.email,
    notifyemail: MAX.email,
    replytoemail: MAX.email,
    billingemail: MAX.email,
    escalationemail: MAX.emailList,
    to: MAX.emailList,
    cc: MAX.emailList,
    bcc: MAX.emailList,
    toemail: MAX.emailList,
    emails: MAX.emailList,
    phone: MAX.phone,
    contactphone: MAX.phone,
    url: MAX.url,
    website: MAX.url,
    linkedinurl: MAX.url,
    calendarlink: MAX.url,
    bookinglink: MAX.url,
    domain: MAX.domain,
    customtrackingdomain: MAX.domain,
    q: MAX.search,
    search: MAX.search,
    timezone: MAX.timezone,
    defaulttimezone: MAX.timezone,
    gstin: 20,
    billingaddress: MAX.address,
    physicaladdress: MAX.address,
    billingstate: MAX.label,
    billingcountry: MAX.label,
    note: MAX.note,
    notes: MAX.note,
    crmnotes: MAX.note,
    activitynote: MAX.note,
    reason: MAX.note,
    lostreason: MAX.note,
    pausereason: MAX.note,
    text: MAX.message,
    message: MAX.message,
    content: MAX.message,
    body: MAX.message,
    bodytext: MAX.message,
    drafttext: MAX.message,
    editedbodytext: MAX.message,
    suggestedbody: MAX.message,
    bodytemplate: MAX.message,
    bodyhtml: MAX.html,
    html: MAX.html,
    signaturehtml: MAX.html,
    token: MAX.secret,
    accesstoken: MAX.secret,
    secret: MAX.secret,
    code: MAX.secret,
    apikey: MAX.secret,
};

/** Fields that must stay on one line (a line break in one could also forge a mail header). */
const ONE_LINE = new Set([
    'name', 'firstname', 'lastname', 'senderfirstname', 'senderlastname', 'fullname', 'displayname', 'fromname',
    'contactname', 'workspacename', 'title', 'jobtitle', 'subject', 'subjecttemplate', 'email', 'contactemail',
    'notifyemail', 'replytoemail', 'billingemail',
]);

/** Left alone: imported rows and files have their own limits, and the rest is the app's own state. */
const SKIP = new Set([
    'leads', 'rows', 'csvtext', 'csv', 'customfields', 'customvariables', 'attachments', 'media', 'files', 'file',
    'data', 'audio', 'image', 'pagecontext', 'rawfilters', 'componentstack', 'stack',
]);

/** Markup, code and escape characters have no place in a name. Apostrophes and every language do. */
// (a lone "->" or ">" is ordinary; only something that opens a tag is refused)
const BAD_NAME = /<(?=[a-z!/?])|[{}`\\;\u0000-\u001f\u007f\u2028\u2029]/i;
/** Postgres refuses a NUL character and half of an emoji pair: the save would fail later. */
const UNSTORABLE = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const WORDS: Record<string, string> = {
    bodyHtml: 'Message', body_html: 'Message', bodyText: 'Message', body_text: 'Message', body: 'Message',
    signature_html: 'Signature', crm_notes: 'Notes', q: 'Search', cc: 'CC', bcc: 'BCC', gstin: 'GSTIN', url: 'Link',
};

/** "first_name" / "firstName" → "First name". */
export function fieldLabel(key: string): string {
    if (WORDS[key]) return WORDS[key];
    const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim().toLowerCase();
    return words ? words[0].toUpperCase() + words.slice(1) : 'This field';
}

export const tooLong = (label: string, max: number) => `${label} is too long. Keep it to ${max.toLocaleString('en-US')} characters or fewer.`;

/** A name the person gives to something: null when fine, otherwise what to tell them. */
export function nameProblem(value: unknown, label = 'Name', max: number = MAX.name): string | null {
    if (typeof value !== 'string') return null;
    const v = value.trim();
    if (v.length > max) return tooLong(label, max);
    if (BAD_NAME.test(v)) return `${label} can't contain HTML tags, { } ; \\ \` or line breaks.`;
    if (v && !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(v)) return `${label} needs at least one letter or number.`;
    return null;
}

export type InputRules = {
    /** fields that name something, with the label to show: { name: 'Campaign name' } */
    names?: Record<string, string>;
    /** tighter or looser than the table, by field name as sent */
    limits?: Record<string, number>;
};

/**
 * Walks everything a request carries and returns the first problem in plain words, or null.
 * `names` applies to the top level only; lengths apply at any depth.
 */
export function inputProblem(input: unknown, rules: InputRules = {}): string | null {
    let seen = 0;
    const walk = (value: unknown, key: string, depth: number): string | null => {
        if (++seen > 20_000 || depth > 12) return null; // the body size cap bounds what is left
        if (typeof value === 'string') {
            const flat = key.toLowerCase().replace(/_/g, '');
            const label = fieldLabel(key);
            if (UNSTORABLE.test(value)) return `${label} has a character that can't be saved. Retype it instead of pasting.`;
            const max = rules.limits?.[key] ?? BY_KEY[flat] ?? MAX.other;
            if (value.length > max) return tooLong(label, max);
            if (ONE_LINE.has(flat) && /[\r\n]/.test(value.trim())) return `${label} has to be on one line.`;
            return null;
        }
        if (Array.isArray(value)) {
            for (const item of value) {
                const problem = walk(item, key, depth + 1);
                if (problem) return problem;
            }
            return null;
        }
        if (value && typeof value === 'object') {
            for (const [k, v] of Object.entries(value)) {
                if (SKIP.has(k.toLowerCase().replace(/_/g, ''))) continue;
                const problem = walk(v, k, depth + 1);
                if (problem) return problem;
            }
        }
        return null;
    };

    if (rules.names && input && typeof input === 'object') {
        for (const [key, label] of Object.entries(rules.names)) {
            const problem = nameProblem((input as Record<string, unknown>)[key], label, rules.limits?.[key] ?? MAX.name);
            if (problem) return problem;
        }
    }
    return walk(input, '', 0);
}

/** A zod "too big" message in plain words; other messages are passed on. */
export function plainIssue(
    error: { issues: { code?: string; message: string; path: PropertyKey[]; maximum?: number | bigint; origin?: string }[] },
    fallback = 'Check the details and try again.',
): string {
    const issue = error.issues[0];
    if (!issue) return fallback;
    if (issue.code === 'too_big' && issue.origin === 'string') {
        const key = [...issue.path].reverse().find((p) => typeof p === 'string') as string | undefined;
        return tooLong(fieldLabel(key ?? ''), Number(issue.maximum));
    }
    return /^(Too big|Too small|Invalid)/.test(issue.message) ? fallback : issue.message;
}
