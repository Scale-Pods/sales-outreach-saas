"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bell, Bold, Check, CircleDot, Code, Eye, Italic, KeyRound, Megaphone, Send, Strikethrough } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button, Callout, Card, Checkbox, Input, Select, Toggle, cx, toast } from "@/components/saas/ui";
import { WaPreview, type WaPreviewProps } from "@/components/whatsapp/wa-preview";
import {
    ACTION_LABELS,
    ButtonRow,
    CountedInput,
    EmojiButton,
    IssueLines,
    Labelled,
    MediaDrop,
    SearchSelect,
    VariableMenu,
    blankButton,
    type Column,
    type EditorButton,
    type Media,
    type MediaFormat,
} from "@/components/whatsapp/template-fields";
import { orderButtons, placeholders, variableNames, isTrackedUrl } from "@/lib/whatsapp/meta-template";
import { LANGUAGES, TTL_CHOICES, languageName } from "@/lib/whatsapp/template-options";
import {
    DEFAULT_AUTH,
    LIMITS,
    MEDIA_RULES,
    autofillVariable,
    bodyLength,
    checkTemplate,
    duration,
    fillVariables,
    type AuthSettings,
    type HeaderFormat,
    type Issue,
    type TemplateButton,
    type TemplateCategory,
    type TemplateDraft,
    type TemplateKind,
    type VariableType,
} from "@/lib/whatsapp/template-rules";
import { AiMark } from '@/components/platform/ai-mark';

/**
 * The template editor, laid out like Meta's in WhatsApp Manager: set up (category and type), edit
 * (name, language, content, variable samples, buttons, validity period) with a WhatsApp preview
 * beside it, and submit for review. Every check is in lib/whatsapp/template-rules.ts. A variable can
 * be tied to a column of the lead data, which campaigns then fill it from.
 */
const ACCENT = "#10B981";
const SUBMIT_TIMEOUT_MS = 60_000;
/** bookkeeping that lead discovery stores on a lead, never something to put in a message */
const SYSTEM_COLUMN = /^(preview_only|lead_gen_job_id|source_provider|enriched|enriched_by|enriched_at)$/;

type MediaSample = Exclude<HeaderFormat, "TEXT">;

type State = {
    name: string;
    category: TemplateCategory;
    kind: TemplateKind;
    language: string;
    variableType: VariableType;
    mediaSample: MediaSample;
    headerText: string;
    headerSample: string;
    media: Media | null;
    body: string;
    /** sample text by variable name or number */
    samples: Record<string, string>;
    footer: string;
    buttons: EditorButton[];
    ttlSeconds: number | null;
    offerText: string;
    offerExpires: boolean;
    linkTracking: boolean;
    auth: AuthSettings;
    /** lead data filling a text variable, keyed "body:<name>" or "header:<name>" */
    bindings: Record<string, string>;
};

const blank = (): State => ({
    name: "",
    category: "MARKETING",
    kind: "DEFAULT",
    language: "en",
    variableType: "NUMBER",
    mediaSample: "NONE",
    headerText: "",
    headerSample: "",
    media: null,
    body: "",
    samples: {},
    footer: "",
    buttons: [],
    ttlSeconds: null,
    offerText: "",
    offerExpires: false,
    linkTracking: true,
    auth: { ...DEFAULT_AUTH },
    bindings: {},
});

export type EditingTemplate = {
    id: string;
    metaId: string | null;
    name: string;
    language: string;
    category: "MARKETING" | "UTILITY";
    status: string;
    headerFormat: HeaderFormat;
    headerText: string;
    body: string;
    samples: string[];
    footer: string;
    buttons: TemplateButton[];
    kind?: TemplateKind;
    variableType?: VariableType;
    headerSample?: string;
    offerText?: string;
    offerExpires?: boolean;
    ttlSeconds?: number | null;
    bindings?: Record<string, string>;
    /** where each button that counts clicks leads, by button position */
    trackedLinks?: Record<string, string>;
};

function fromExisting(e: EditingTemplate): State {
    const named = e.variableType === "NAMED";
    const names = variableNames(e.body, named);
    const bindings = e.bindings ?? {};
    return {
        ...blank(),
        name: e.name,
        category: e.category,
        kind: e.kind ?? "DEFAULT",
        language: e.language,
        variableType: e.variableType ?? "NUMBER",
        mediaSample: e.headerFormat === "TEXT" ? "NONE" : e.headerFormat,
        headerText: e.headerText,
        headerSample: e.headerSample ?? "",
        body: e.body,
        samples: Object.fromEntries(names.map((n, i) => [n, e.samples[i] ?? ""])),
        footer: e.footer,
        buttons: e.buttons.map((b, i) => {
            const column = bindings[`url:${i}`] ?? bindings[`code:${i}`];
            // a counted button is shown with the page it opens, not the address that counts
            if (b.type === "URL" && isTrackedUrl(b.url)) return { ...b, url: e.trackedLinks?.[String(i)] ?? "", sample: undefined, count: true, column };
            return { ...b, column };
        }),
        ttlSeconds: e.ttlSeconds ?? null,
        offerText: e.offerText ?? "",
        offerExpires: e.offerExpires ?? false,
        bindings,
    };
}

/** A column name as a named variable: lowercase letters and _ only, and not one already used. */
function variableName(column: string | null, taken: string[]): string {
    const base = (column ?? "value").toLowerCase().replace(/[^a-z_]+/g, "_").replace(/^_+|_+$/g, "") || "value";
    let name = base;
    for (let i = 0; taken.includes(name); i++) name = `${base}_${"bcdefghijklmnopqrstuvwxyz"[i % 25]}${i >= 25 ? "x" : ""}`;
    return name;
}

/** Rewrites every variable when "Type of variable" changes, keeping each one's sample and column. */
function convertVariables(s: State, to: VariableType): State {
    if (s.variableType === to) return s;
    const named = to === "NAMED";
    const samples: Record<string, string> = {};
    const bindings: Record<string, string> = {};
    const map = new Map<string, string>();
    for (const [i, old] of variableNames(s.body, !named).entries()) {
        const next = named ? variableName(s.bindings[`body:${old}`] ?? null, [...map.values()]) : String(i + 1);
        map.set(old, next);
        if (s.samples[old]) samples[next] = s.samples[old];
        if (s.bindings[`body:${old}`]) bindings[`body:${next}`] = s.bindings[`body:${old}`];
    }
    const body = s.body.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (m, v) => (map.has(v) ? `{{${map.get(v)}}}` : m));
    const [head] = placeholders(s.headerText);
    let headerText = s.headerText;
    if (head !== undefined) {
        const next = named ? variableName(s.bindings[`header:${head}`] ?? null, [...map.values()]) : "1";
        headerText = headerText.replace(/\{\{[^{}]*\}\}/, `{{${next}}}`);
        if (s.bindings[`header:${head}`]) bindings[`header:${next}`] = s.bindings[`header:${head}`];
    }
    return { ...s, variableType: to, body, headerText, samples, bindings };
}

const headerFormatOf = (s: State): HeaderFormat => (s.mediaSample !== "NONE" ? s.mediaSample : s.headerText.trim() ? "TEXT" : "NONE");

/** The draft exactly as it is checked and sent. */
function toDraft(s: State, name: string, existing: TemplateDraft["existing"]): TemplateDraft & { buttons: EditorButton[] } {
    const auth = s.category === "AUTHENTICATION";
    const named = s.variableType === "NAMED";
    const headerFormat = auth ? "NONE" : headerFormatOf(s);
    return {
        name,
        category: s.category,
        language: s.language,
        kind: auth ? "DEFAULT" : s.kind,
        variableType: s.variableType,
        headerFormat,
        headerText: headerFormat === "TEXT" ? s.headerText : "",
        headerSample: headerFormat === "TEXT" && placeholders(s.headerText).length ? s.headerSample : "",
        headerMediaHandle: s.media?.handle ?? null,
        body: auth ? "" : s.body,
        samples: auth ? [] : variableNames(s.body, named).map((n) => s.samples[n] ?? ""),
        footer: auth ? "" : s.footer,
        buttons: auth || s.kind === "CALL_PERMISSION" ? [] : s.buttons,
        ttlSeconds: s.ttlSeconds,
        offerText: s.kind === "LIMITED_TIME_OFFER" ? s.offerText : "",
        offerExpires: s.kind === "LIMITED_TIME_OFFER" && s.offerExpires,
        linkTracking: s.linkTracking,
        auth: auth ? s.auth : undefined,
        existing,
    };
}

/** Which column fills which value, keyed the way sending reads them (button positions as Meta gets them). */
function bindingsOf(s: State, draft: TemplateDraft & { buttons: EditorButton[] }): Record<string, string> {
    const out: Record<string, string> = {};
    const named = s.variableType === "NAMED";
    for (const n of variableNames(draft.body, named)) if (s.bindings[`body:${n}`]) out[`body:${n}`] = s.bindings[`body:${n}`];
    const [head] = placeholders(draft.headerText);
    if (head !== undefined && s.bindings[`header:${head}`]) out[`header:${head}`] = s.bindings[`header:${head}`];
    orderButtons(draft.buttons).forEach((b, i) => {
        if (!b.column) return;
        if (b.type === "URL" && b.url.includes("{{")) out[`url:${i}`] = b.column;
        if (b.type === "COPY_CODE") out[`code:${i}`] = b.column;
    });
    return out;
}

/** The preview, filled with the samples. */
function previewOf(s: State): WaPreviewProps {
    if (s.category === "AUTHENTICATION") {
        return {
            headerFormat: "NONE",
            body: `*123456* is your verification code.${s.auth.securityRecommendation ? " For your security, do not share this code." : ""}`,
            footer: s.auth.expiryMinutes ? `This code expires in ${s.auth.expiryMinutes} minute${s.auth.expiryMinutes === 1 ? "" : "s"}.` : "",
            buttons: [{ type: "COPY_CODE", text: s.auth.otpType === "COPY_CODE" ? s.auth.buttonText || "Copy code" : "Autofill" }],
        };
    }
    const named = s.variableType === "NAMED";
    const format = headerFormatOf(s);
    const buttons = s.kind === "CALL_PERMISSION" ? [{ type: "VOICE_CALL" as const, text: "Choose preference" }] : orderButtons(s.buttons).map((b) => ({ type: b.type, text: b.text }));
    return {
        headerFormat: format,
        headerText: format === "TEXT" ? fillVariables(s.headerText, [s.headerSample || undefined]) : "",
        mediaUrl: s.media?.previewUrl,
        mediaName: s.media?.filename,
        body: fillVariables(s.body, variableNames(s.body, named).map((n) => s.samples[n])),
        footer: s.kind === "LIMITED_TIME_OFFER" ? "" : s.footer,
        buttons,
        ...(s.kind === "LIMITED_TIME_OFFER" ? { offer: { text: s.offerText, expires: s.offerExpires } } : {}),
    };
}

/** An AI second opinion on the wording before it goes to Meta. */
function CopyCheck({ draft }: { draft: TemplateDraft }) {
    const [busy, setBusy] = useState(false);
    const [out, setOut] = useState<{ for: string; verdict: "good" | "improve"; points: string[] } | null>(null);
    const parts = { category: draft.category, header: draft.headerText || undefined, body: draft.body, footer: draft.footer || undefined, buttons: draft.buttons.map((b) => b.text).filter(Boolean) };
    const key = JSON.stringify(parts);
    // advice about wording that has since changed is taken away
    const current = out?.for === key ? out : null;
    const check = async () => {
        setBusy(true);
        try {
            const res = await fetch("/api/integrations/whatsapp/templates/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: key });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
            setOut({ for: key, verdict: j.verdict, points: j.points ?? [] });
        } catch (e: any) {
            toast("Couldn't check it", { description: e.message, tone: "error" });
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="mt-3 space-y-2">
            <Button size="sm" variant="secondary" icon={AiMark} loading={busy} disabled={busy || !draft.body.trim()} onClick={check}>
                Check my message with AI
            </Button>
            {current && (
                <div className="glass-inset rounded-xl p-3 text-[12px] text-fg-2">
                    {current.verdict === "good" ? (
                        <p>It reads well: nothing to change.</p>
                    ) : (
                        <ul className="list-disc space-y-1 pl-4">
                            {current.points.map((p) => (
                                <li key={p}>{p}</li>
                            ))}
                        </ul>
                    )}
                    <p className="mt-1.5 text-[11px] text-fg-3">AI advice. Meta makes the decision.</p>
                </div>
            )}
        </div>
    );
}

/* ───────────── step 1: category and type ───────────── */

const CATEGORIES: { value: TemplateCategory; label: string; icon: typeof Bell }[] = [
    { value: "MARKETING", label: "Marketing", icon: Megaphone },
    { value: "UTILITY", label: "Utility", icon: Bell },
    { value: "AUTHENTICATION", label: "Authentication", icon: KeyRound },
];

type TypeOption = { id: string; kind?: TemplateKind; title: string; text: string; unavailable?: boolean };
const TYPES: Record<TemplateCategory, TypeOption[]> = {
    MARKETING: [
        { id: "DEFAULT", kind: "DEFAULT", title: "Default", text: "Send messages with media and customised buttons to engage your customers." },
        { id: "LIMITED_TIME_OFFER", kind: "LIMITED_TIME_OFFER", title: "Limited-time offer", text: "Show an offer with a coupon code and, if you like, when it ends." },
        { id: "CALL_PERMISSION", kind: "CALL_PERMISSION", title: "Calling permissions request", text: "Ask customers if you can call them on WhatsApp." },
        { id: "CATALOG", title: "Catalog", text: "Not in this editor yet. Make it in WhatsApp Manager.", unavailable: true },
        { id: "CAROUSEL", title: "Carousel", text: "Not in this editor yet. Make it in WhatsApp Manager.", unavailable: true },
    ],
    UTILITY: [
        { id: "DEFAULT", kind: "DEFAULT", title: "Default", text: "Send messages about an existing order or account." },
        { id: "CALL_PERMISSION", kind: "CALL_PERMISSION", title: "Calling permissions request", text: "Ask customers if you can call them on WhatsApp." },
    ],
    AUTHENTICATION: [{ id: "DEFAULT", kind: "DEFAULT", title: "One-time passcode", text: "Send a code to confirm it's really them. Meta fixes the wording." }],
};

const ABOUT: Record<string, { good: string; areas: string; sample: WaPreviewProps }> = {
    "MARKETING:DEFAULT": {
        good: "Introductions, follow-ups, offers, event invites and news.",
        areas: "Media, header, message, footer, buttons",
        sample: { headerFormat: "IMAGE", body: "Hi Priya, we've opened new *demo slots* for next week. Would you like one?", footer: "Reply STOP to opt out", buttons: [{ type: "URL", text: "Book a demo" }, { type: "QUICK_REPLY", text: "Not now" }] },
    },
    "MARKETING:LIMITED_TIME_OFFER": {
        good: "Time-bound discounts and launch offers.",
        areas: "Image or video, message, offer heading, code and link buttons",
        sample: { headerFormat: "IMAGE", offer: { text: "20% off", expires: true }, body: "Hi Priya, use your code before the offer ends.", buttons: [{ type: "COPY_CODE", text: "Copy offer code" }, { type: "URL", text: "Shop now" }] },
    },
    "MARKETING:CALL_PERMISSION": {
        good: "Asking before you call someone on WhatsApp.",
        areas: "Header, message, footer",
        sample: { headerFormat: "NONE", body: "Hi Priya, may we call you on WhatsApp about your enquiry?", buttons: [{ type: "VOICE_CALL", text: "Choose preference" }] },
    },
    "UTILITY:DEFAULT": {
        good: "Order updates, appointment reminders and account alerts.",
        areas: "Media, header, message, footer, buttons",
        sample: { headerFormat: "NONE", body: "Hi Priya, your meeting is confirmed for Tuesday at 11:00.", buttons: [{ type: "URL", text: "View details" }] },
    },
    "UTILITY:CALL_PERMISSION": {
        good: "Asking to call about an order or account.",
        areas: "Header, message, footer",
        sample: { headerFormat: "NONE", body: "Hi Priya, may we call you on WhatsApp about your booking?", buttons: [{ type: "VOICE_CALL", text: "Choose preference" }] },
    },
    "AUTHENTICATION:DEFAULT": {
        good: "Sign-in and account verification codes.",
        areas: "Code delivery, expiry, button text",
        sample: { headerFormat: "NONE", body: "*123456* is your verification code. For your security, do not share this code.", footer: "This code expires in 10 minutes.", buttons: [{ type: "COPY_CODE", text: "Copy code" }] },
    },
};

function Stepper({ step, submitting }: { step: 1 | 2; submitting: boolean }) {
    const current = submitting ? 3 : step;
    return (
        <ol className="mb-4 flex flex-wrap items-center gap-x-1 gap-y-1.5">
            {["Set up template", "Edit template", "Submit for review"].map((label, i) => {
                const n = i + 1;
                return (
                    <li key={label} aria-current={n === current ? "step" : undefined} className={cx("flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold", n === current ? "bg-tint/[0.07] text-fg" : "text-fg-3")}>
                        {n < current ? <Check size={15} style={{ color: ACCENT }} /> : <CircleDot size={15} style={n === current ? { color: ACCENT } : { opacity: 0.5 }} />}
                        {label}
                    </li>
                );
            })}
        </ol>
    );
}

function Section({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) {
    return (
        <section className="glass-inset space-y-4 rounded-xl p-4">
            <div>
                <h4 className="text-[14px] font-semibold text-fg">{title}</h4>
                {text && <p className="mt-0.5 text-[12px] leading-relaxed text-fg-3">{text}</p>}
            </div>
            {children}
        </section>
    );
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
    return j as T;
}

export function TemplateBuilder({
    existing = [],
    connectionId = null,
    editing = null,
    onCancelEdit,
    onSubmitted,
}: {
    existing?: TemplateDraft["existing"];
    /** the number whose WhatsApp Business account gets the template; null means the default number */
    connectionId?: string | null;
    editing?: EditingTemplate | null;
    onCancelEdit?: () => void;
    onSubmitted: (templates: any[]) => void;
}) {
    const [t, setT] = useState<State>(blank);
    const [step, setStep] = useState<1 | 2>(1);
    const [busy, setBusy] = useState<"" | "upload" | "submit">("");
    const [touched, setTouched] = useState(false);
    const [columns, setColumns] = useState<Column[]>([]);
    const bodyRef = useRef<HTMLTextAreaElement>(null);
    const topRef = useRef<HTMLDivElement>(null);
    const set = (p: Partial<State>) => setT((x) => ({ ...x, ...p }));
    // the two steps differ a lot in height, so each opens at its top
    const goTo = (next: 1 | 2) => {
        setStep(next);
        requestAnimationFrame(() => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    };

    useEffect(() => {
        setT(editing ? fromExisting(editing) : blank());
        setStep(editing ? 2 : 1);
        setTouched(false);
    }, [editing]);

    useEffect(() => {
        fetch("/api/whatsapp/lead-fields", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => setColumns([...(j?.fields ?? []), ...(j?.custom ?? [])].filter((c) => c.count > 0 && !SYSTEM_COLUMN.test(c.key)).map((c) => ({ key: c.key, label: c.label }))))
            .catch(() => undefined);
    }, []);

    const isEditing = Boolean(editing);
    const status = String(editing?.status || "").toUpperCase();
    const categoryLocked = isEditing && status !== "REJECTED";
    const auth = t.category === "AUTHENTICATION";
    const named = t.variableType === "NAMED";
    const lto = !auth && t.kind === "LIMITED_TIME_OFFER";
    const permission = !auth && t.kind === "CALL_PERMISSION";

    const prefixed = !isEditing && !t.name.startsWith("sales_");
    const fullName = isEditing ? editing!.name : t.name ? (prefixed ? `sales_${t.name}` : t.name) : "";
    const draft = toDraft(t, fullName, isEditing ? (existing ?? []).filter((e) => e.name !== editing!.name) : existing);
    const issues = checkTemplate(draft);
    const errors = issues.filter((i) => i.level === "error");
    // an empty field isn't marked red until it has been worked on, or the person asks what's left
    const started: Partial<Record<Issue["field"], boolean>> = {
        name: Boolean(t.name),
        header: t.mediaSample !== "NONE" || Boolean(t.headerText),
        body: Boolean(t.body),
        samples: true,
        footer: Boolean(t.footer),
        buttons: t.buttons.length > 0,
        offer: Boolean(t.offerText),
        auth: true,
        ttl: true,
        category: true,
    };
    const of = (f: Issue["field"]) => issues.filter((i) => i.field === f && (touched || i.level !== "error" || started[f]));

    const vars = variableNames(t.body, named);
    const [headerVar] = placeholders(t.headerText);

    /* ── writing the message ── */
    const insertAtCaret = (before: string, after = "") => {
        const el = bodyRef.current;
        const start = el?.selectionStart ?? t.body.length;
        const end = el?.selectionEnd ?? t.body.length;
        set({ body: t.body.slice(0, start) + before + t.body.slice(start, end) + after + t.body.slice(end) });
        requestAnimationFrame(() => {
            el?.focus();
            const pos = after ? (start === end ? start + before.length : end + before.length + after.length) : end + before.length;
            el?.setSelectionRange(pos, pos);
        });
    };
    const addBodyVariable = (column: string | null) => {
        const name = named ? variableName(column, vars) : String(vars.length + 1);
        insertAtCaret(`{{${name}}}`);
        if (column) setT((x) => ({ ...x, bindings: { ...x.bindings, [`body:${name}`]: column } }));
    };
    const addHeaderVariable = (column: string | null) => {
        const name = named ? variableName(column, vars) : "1";
        setT((x) => ({
            ...x,
            headerText: `${x.headerText}${x.headerText && !x.headerText.endsWith(" ") ? " " : ""}{{${name}}}`,
            bindings: column ? { ...x.bindings, [`header:${name}`]: column } : x.bindings,
        }));
    };
    const onBodyChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const el = e.target;
        const filled = named ? null : autofillVariable(el.value, el.selectionStart ?? el.value.length);
        if (!filled) return set({ body: el.value });
        set({ body: filled.text });
        requestAnimationFrame(() => el.setSelectionRange(filled.caret, filled.caret));
    };

    /* ── header media ── */
    const upload = async (file: File) => {
        const format = t.mediaSample as MediaFormat;
        const rule = MEDIA_RULES[format];
        if (!rule.types.includes(file.type)) return toast(`That file won't work as a ${format.toLowerCase()} header`, { description: `Use ${rule.label}.`, tone: "error" });
        if (file.size > rule.maxBytes) return toast("That file is too big", { description: rule.label, tone: "error" });
        setBusy("upload");
        try {
            // the file goes straight to private storage, then the server hands it to Meta
            const { path, uploadUrl } = await postJson<{ path: string; uploadUrl: string }>("/api/integrations/whatsapp/templates/media", { action: "start", format, type: file.type, size: file.size });
            const put = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": file.type, "x-upsert": "true" }, body: file });
            if (!put.ok) throw new Error(`The upload stopped (HTTP ${put.status}). Try again.`);
            const done = await postJson<Media>("/api/integrations/whatsapp/templates/media", { action: "finish", format, path, filename: file.name, connection_id: connectionId ?? undefined });
            set({ media: { ...done, previewUrl: URL.createObjectURL(file) } });
        } catch (e: any) {
            toast("Couldn't upload the sample", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };

    /* ── buttons ── */
    const counts = (type: TemplateButton["type"]) => t.buttons.filter((b) => b.type === type).length;
    const limitOf: Record<TemplateButton["type"], number> = { QUICK_REPLY: LIMITS.buttons, URL: LIMITS.urlButtons, PHONE_NUMBER: LIMITS.phoneButtons, COPY_CODE: LIMITS.copyButtons, VOICE_CALL: 1, FLOW: 1 };
    const full = t.buttons.length >= LIMITS.buttons;
    const offered = (type: TemplateButton["type"]) => !lto || type === "URL" || type === "COPY_CODE";
    const canAdd = (type: TemplateButton["type"]) => offered(type) && !full && counts(type) < limitOf[type];
    const addButton = (b: EditorButton) => {
        setT((x) => {
            if (b.type !== "QUICK_REPLY") return { ...x, buttons: [...x.buttons, b] };
            const last = x.buttons.map((y) => y.type).lastIndexOf("QUICK_REPLY");
            const at = last < 0 ? x.buttons.length : last + 1;
            return { ...x, buttons: [...x.buttons.slice(0, at), b, ...x.buttons.slice(at)] };
        });
    };
    const [dragging, setDragging] = useState<number | null>(null);
    const move = (from: number, to: number) => {
        if (from === to) return;
        setT((x) => {
            const buttons = [...x.buttons];
            const [b] = buttons.splice(from, 1);
            buttons.splice(to, 0, b);
            return { ...x, buttons };
        });
    };
    const group = (quick: boolean) => t.buttons.map((b, i) => ({ b, i })).filter(({ b }) => (b.type === "QUICK_REPLY") === quick);

    const rows = (quick: boolean) => {
        const list = group(quick);
        return list.map(({ b, i }, at) => (
            <ButtonRow
                key={i}
                button={b}
                columns={columns}
                maxCode={lto ? LIMITS.offerCode : LIMITS.code}
                // changing a row's type doesn't add a button, so only the per-type limit applies
                actions={(Object.keys(ACTION_LABELS) as (keyof typeof ACTION_LABELS)[]).filter((type) => type === b.type || (offered(type) && counts(type) < limitOf[type])).map((type) => ({ value: type, label: ACTION_LABELS[type] }))}
                onChange={(next) => set({ buttons: t.buttons.map((x, j) => (j === i ? next : x)) })}
                onRemove={() => set({ buttons: t.buttons.filter((_, j) => j !== i) })}
                onMove={(by) => list[at + by] && move(i, list[at + by].i)}
                drag={{
                    dragging: dragging === i,
                    onStart: () => setDragging(i),
                    onOver: () => {
                        // only within its own group
                        if (dragging === null || dragging === i || !list.some((r) => r.i === dragging)) return;
                        move(dragging, i);
                        setDragging(i);
                    },
                    onEnd: () => setDragging(null),
                }}
            />
        ));
    };

    /* ── submit ── */
    const submit = async () => {
        setTouched(true);
        if (errors.length) return toast("Fix the items marked in red first", { description: errors[0].message, tone: "error" });
        setBusy("submit");
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), SUBMIT_TIMEOUT_MS);
        try {
            const { existing: _e, headerMediaHandle: _h, name: _n, language: _l, ...parts } = draft;
            const shared = {
                ...parts,
                connection_id: connectionId ?? undefined,
                headerText: draft.headerFormat === "TEXT" ? draft.headerText : undefined,
                headerMedia: t.media && draft.headerFormat === t.mediaSample ? { handle: t.media.handle, path: t.media.path, mime: t.media.mime } : null,
                footer: draft.footer || undefined,
                bindings: bindingsOf(t, draft),
            };
            const payload = isEditing ? { ...shared, id: editing!.id } : { ...shared, builder: true, name: fullName, language: t.language };
            const res = await fetch("/api/integrations/whatsapp/templates", {
                method: isEditing ? "PATCH" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal: ctl.signal,
            });
            const j = (await res.json().catch(() => ({}))) as { templates?: any[]; error?: string; bindingsSaved?: boolean };
            if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
            toast(isEditing ? "Template edit sent to Meta" : "Template sent to Meta for review", {
                description:
                    j.bindingsSaved === false
                        ? "Meta has it. Your column choices weren't saved, because the database update for them hasn't been run yet."
                        : "Meta usually decides within 24 hours. The status here updates when you press Check status.",
            });
            onSubmitted(j.templates || []);
            if (isEditing && onCancelEdit) onCancelEdit();
            setT(blank());
            setStep(1);
            setTouched(false);
        } catch (e: any) {
            const timedOut = e?.name === "AbortError";
            toast(timedOut ? "Meta is taking too long" : "Meta didn't accept it", {
                description: timedOut ? "Press Check status in a minute: it may have gone through." : e.message,
                tone: "error",
            });
        } finally {
            clearTimeout(timer);
            setBusy("");
        }
    };

    const typeOption = TYPES[t.category].find((o) => o.kind === (auth ? "DEFAULT" : t.kind)) ?? TYPES[t.category][0];
    const about = ABOUT[`${t.category}:${auth ? "DEFAULT" : t.kind}`] ?? ABOUT["MARKETING:DEFAULT"];
    const preview = step === 1 ? about.sample : previewOf(t);
    const CategoryIcon = CATEGORIES.find((c) => c.value === t.category)!.icon;
    const columnOptions = [{ value: "", label: "Choose when sending" }, ...columns.map((c) => ({ value: c.key, label: c.label }))];
    const ttlChoices = TTL_CHOICES[t.category];
    const websiteButtons = !auth && !permission && t.buttons.some((b) => b.type === "URL");
    const mediaOptions: { value: MediaSample; label: string }[] = [
        { value: "NONE", label: "None" },
        { value: "IMAGE", label: "Image" },
        { value: "VIDEO", label: "Video" },
        ...(lto ? [] : [{ value: "DOCUMENT" as const, label: "Document" }, { value: "LOCATION" as const, label: "Location" }]),
    ];

    const sampleRow = (key: string, name: string, value: string, onValue: (v: string) => void, bindKey: string) => (
        <div key={key} className="grid gap-2 sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,200px)] sm:items-start">
            <p className="sp-input flex items-center font-mono text-[12px] text-fg-3" title={`{{${name}}}`}>
                <span className="truncate">{`{{${name}}}`}</span>
            </p>
            <div className="min-w-0">
                <Input value={value} maxLength={200} placeholder={`Enter content for {{${name}}}`} aria-label={`Sample for {{${name}}}`} style={value.trim() ? undefined : { borderColor: "rgb(239 68 68)" }} onChange={(e) => onValue(e.target.value)} />
                {!value.trim() && <p className="mt-1 text-[11.5px] text-danger">Add sample text</p>}
            </div>
            <Select
                value={t.bindings[bindKey] ?? ""}
                aria-label={`Lead data for {{${name}}}`}
                options={columnOptions}
                onChange={(e) => setT((x) => ({ ...x, bindings: { ...x.bindings, [bindKey]: e.target.value } }))}
            />
        </div>
    );

    return (
        <Card
            title={isEditing ? `Edit template: ${editing!.name}` : "Create template"}
            description={isEditing ? "Submitting replaces the whole template and sends it back to Meta for review." : "Set it up, write it, then send it to Meta for review."}
            icon={CategoryIcon}
            accent={ACCENT}
            actions={
                isEditing && onCancelEdit ? (
                    <Button size="sm" variant="ghost" onClick={onCancelEdit}>
                        Cancel edit
                    </Button>
                ) : undefined
            }
        >
            <div ref={topRef} className="scroll-mt-20">
                <Stepper step={step} submitting={busy === "submit"} />
            </div>
            {isEditing && (
                <div className="mb-4">
                    <Callout tone="amber" title="Meta's limits on edits">
                        {status === "REJECTED"
                            ? "A rejected template can be edited any number of times and can change category."
                            : "An approved or paused template can be edited once in 24 hours and 10 times in 30 days, and keeps its category."}
                    </Callout>
                </div>
            )}

            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
                <div className="min-w-0 space-y-4">
                    {step === 1 ? (
                        <Section title="Set up your template" text="Choose the category that fits your message, then the kind of message you want to send.">
                            <div role="tablist" aria-label="Category" className="grid grid-cols-1 overflow-hidden rounded-lg border sm:grid-cols-3" style={{ borderColor: "var(--line-strong)" }}>
                                {CATEGORIES.map((c) => (
                                    <button
                                        key={c.value}
                                        type="button"
                                        role="tab"
                                        aria-selected={t.category === c.value}
                                        onClick={() => set({ category: c.value, kind: "DEFAULT", ttlSeconds: null })}
                                        className={cx("flex items-center justify-center gap-2 px-3 py-2.5 text-[13px] font-semibold", t.category === c.value ? "bg-tint/[0.09] text-fg" : "text-fg-3 hover:bg-tint/[0.04]")}
                                    >
                                        <c.icon size={14} /> {c.label}
                                    </button>
                                ))}
                            </div>
                            <div role="radiogroup" aria-label="Kind of message" className="space-y-1.5">
                                {TYPES[t.category].map((o) => {
                                    const on = o.id === typeOption.id;
                                    return (
                                        <button
                                            key={o.id}
                                            type="button"
                                            role="radio"
                                            aria-checked={on}
                                            disabled={o.unavailable}
                                            onClick={() => o.kind && set({ kind: o.kind, ...(o.kind === "LIMITED_TIME_OFFER" ? { footer: "", headerText: "", mediaSample: t.mediaSample === "IMAGE" || t.mediaSample === "VIDEO" ? t.mediaSample : "NONE", buttons: t.buttons.filter((b) => b.type === "URL" || b.type === "COPY_CODE") } : {}) })}
                                            className={cx("flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left", on ? "bg-tint/[0.08]" : "hover:bg-tint/[0.04]", o.unavailable && "cursor-not-allowed opacity-50")}
                                        >
                                            <span className="mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2" style={{ borderColor: on ? ACCENT : "var(--line-strong)" }}>
                                                {on && <span className="h-1.5 w-1.5 rounded-full" style={{ background: ACCENT }} />}
                                            </span>
                                            <span className="min-w-0">
                                                <span className="block text-[13px] font-semibold text-fg">{o.title}</span>
                                                <span className="block text-[12px] text-fg-3">{o.text}</span>
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </Section>
                    ) : (
                        <>
                            <div className="glass-inset flex items-center gap-3 rounded-xl p-3.5">
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white" style={{ background: ACCENT }}>
                                    <CategoryIcon size={18} />
                                </span>
                                <div className="min-w-0">
                                    <p className="truncate text-[14px] font-semibold text-fg">
                                        {fullName || "New template"} · {languageName(t.language)}
                                    </p>
                                    <p className="text-[12px] text-fg-3">
                                        {CATEGORIES.find((c) => c.value === t.category)!.label} · {typeOption.title}
                                    </p>
                                </div>
                            </div>

                            <Section title="Template name and language">
                                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_210px]">
                                    <Labelled label="Name your template">
                                        <div className="flex items-center gap-1.5">
                                            {prefixed && <span className="shrink-0 font-mono text-[12.5px] text-fg-3" title="Added for you, so sales templates don't mix with your other ones">sales_</span>}
                                            <div className="min-w-0 flex-1">
                                                <CountedInput
                                                    value={t.name}
                                                    max={LIMITS.name - (prefixed ? 6 : 0)}
                                                    disabled={isEditing}
                                                    className="mono"
                                                    placeholder="intro_offer"
                                                    aria-label="Template name"
                                                    onChange={(e) => set({ name: e.target.value.toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "") })}
                                                />
                                            </div>
                                        </div>
                                        <IssueLines items={of("name")} />
                                    </Labelled>
                                    <Labelled label="Select language">
                                        <SearchSelect label="Language" disabled={isEditing} value={t.language} options={LANGUAGES.map(([value, label]) => ({ value, label, hint: value }))} onChange={(language) => set({ language })} />
                                    </Labelled>
                                </div>
                            </Section>

                            {auth ? (
                                <>
                                    <Section title="Code delivery setup" text="Choose how people get the code into your app. Autofill needs an Android app; everyone else copies the code.">
                                        <div role="radiogroup" aria-label="Code delivery" className="space-y-1.5">
                                            {(
                                                [
                                                    ["ZERO_TAP", "Zero-tap autofill", "The code is filled in without a tap. Falls back to autofill or copy."],
                                                    ["ONE_TAP", "One-tap autofill", "One tap sends the code to your app. Falls back to copy."],
                                                    ["COPY_CODE", "Copy code", "People copy the code and paste it into your app."],
                                                ] as const
                                            ).map(([value, title, text]) => (
                                                <button
                                                    key={value}
                                                    type="button"
                                                    role="radio"
                                                    aria-checked={t.auth.otpType === value}
                                                    onClick={() => set({ auth: { ...t.auth, otpType: value } })}
                                                    className={cx("flex w-full items-start gap-3 rounded-xl px-3 py-2 text-left", t.auth.otpType === value ? "bg-tint/[0.08]" : "hover:bg-tint/[0.04]")}
                                                >
                                                    <span className="mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2" style={{ borderColor: t.auth.otpType === value ? ACCENT : "var(--line-strong)" }}>
                                                        {t.auth.otpType === value && <span className="h-1.5 w-1.5 rounded-full" style={{ background: ACCENT }} />}
                                                    </span>
                                                    <span className="min-w-0">
                                                        <span className="block text-[13px] font-semibold text-fg">{title}</span>
                                                        <span className="block text-[12px] text-fg-3">{text}</span>
                                                    </span>
                                                </button>
                                            ))}
                                        </div>
                                        {t.auth.otpType !== "COPY_CODE" && (
                                            <div className="grid gap-3 sm:grid-cols-2">
                                                <Labelled label="Package name">
                                                    <CountedInput value={t.auth.packageName} max={224} placeholder="com.company.app" aria-label="Package name" onChange={(e) => set({ auth: { ...t.auth, packageName: e.target.value } })} />
                                                </Labelled>
                                                <Labelled label="App signature hash">
                                                    <CountedInput value={t.auth.signatureHash} max={11} placeholder="11 characters" aria-label="App signature hash" onChange={(e) => set({ auth: { ...t.auth, signatureHash: e.target.value } })} />
                                                </Labelled>
                                            </div>
                                        )}
                                        {t.auth.otpType === "ZERO_TAP" && (
                                            <Checkbox
                                                checked={t.auth.zeroTapAccepted}
                                                onChange={(zeroTapAccepted) => set({ auth: { ...t.auth, zeroTapAccepted } })}
                                                label="I accept Meta's zero-tap terms"
                                                description="Using zero-tap means you agree to WhatsApp's Business Terms of Service and are responsible for your customers expecting the code to fill in by itself."
                                            />
                                        )}
                                        <IssueLines items={of("auth")} />
                                    </Section>
                                    <Section title="Content" text="Meta writes the message of a passcode template. You choose what it includes.">
                                        <Checkbox checked={t.auth.securityRecommendation} onChange={(securityRecommendation) => set({ auth: { ...t.auth, securityRecommendation } })} label="Add security recommendation" />
                                        <Checkbox checked={t.auth.expiryMinutes !== null} onChange={(on) => set({ auth: { ...t.auth, expiryMinutes: on ? 10 : null } })} label="Add expiry time for the code" />
                                        {t.auth.expiryMinutes !== null && (
                                            <Labelled label="Expires in (minutes)" className="max-w-[200px]">
                                                <Input type="number" min={1} max={LIMITS.passcodeExpiry} value={t.auth.expiryMinutes || ""} aria-label="Expiry in minutes" onChange={(e) => set({ auth: { ...t.auth, expiryMinutes: Number(e.target.value) || 0 } })} />
                                            </Labelled>
                                        )}
                                        <Labelled label="Button text" className="max-w-[320px]">
                                            <CountedInput value={t.auth.buttonText} max={LIMITS.apiButtonText} aria-label="Button text" onChange={(e) => set({ auth: { ...t.auth, buttonText: e.target.value } })} />
                                        </Labelled>
                                    </Section>
                                </>
                            ) : (
                                <>
                                    <Section title="Content" text="Add a header, message and footer. Meta reviews the variables and wording before the template can be used.">
                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <Labelled label="Type of variable">
                                                <Select
                                                    value={t.variableType}
                                                    aria-label="Type of variable"
                                                    onChange={(e) => setT((x) => convertVariables(x, e.target.value as VariableType))}
                                                    options={[
                                                        { value: "NUMBER", label: "Number", hint: "{{1}}, {{2}}" },
                                                        { value: "NAMED", label: "Name", hint: "{{first_name}}" },
                                                    ]}
                                                />
                                            </Labelled>
                                            <Labelled label="Media sample" optional>
                                                <Select value={t.mediaSample} aria-label="Media sample" onChange={(e) => set({ mediaSample: e.target.value as MediaSample, media: null })} options={mediaOptions} />
                                            </Labelled>
                                        </div>
                                        {t.mediaSample in MEDIA_RULES && <MediaDrop format={t.mediaSample as MediaFormat} media={t.media} busy={busy === "upload"} onFile={upload} onClear={() => set({ media: null })} />}
                                        {t.mediaSample === "LOCATION" && <p className="text-[12px] text-fg-3">The place (latitude, longitude, name and address) is chosen each time the message is sent.</p>}

                                        {t.mediaSample === "NONE" && !lto && (
                                            <Labelled label="Header" optional>
                                                <CountedInput value={t.headerText} max={LIMITS.header} placeholder={`Add a short line of text to the header of your message in ${languageName(t.language)}`} aria-label="Header" onChange={(e) => set({ headerText: e.target.value })} />
                                                <div className="mt-1 flex justify-end">
                                                    <VariableMenu columns={columns} onPick={addHeaderVariable} disabled={headerVar !== undefined} title={headerVar !== undefined ? "A header takes one variable" : undefined} />
                                                </div>
                                            </Labelled>
                                        )}
                                        <IssueLines items={of("header")} />

                                        <div>
                                            <div className="mb-1.5 flex items-baseline justify-between gap-2">
                                                <p className="text-[12.5px] font-semibold text-fg">Body</p>
                                                <span className="text-[11px] tabular-nums text-fg-3">
                                                    {bodyLength(t.body)}/{lto ? LIMITS.offerBody : LIMITS.body}
                                                </span>
                                            </div>
                                            <textarea
                                                ref={bodyRef}
                                                className="sp-input"
                                                rows={7}
                                                value={t.body}
                                                onChange={onBodyChange}
                                                aria-label="Body"
                                                placeholder={named ? "Hi {{first_name}}, I noticed your team is growing and thought we could help." : "Hi {{1}}, I noticed your team is growing and thought we could help."}
                                            />
                                            <div className="mt-1 flex flex-wrap items-center justify-end gap-0.5">
                                                <EmojiButton onPick={(e) => insertAtCaret(e)} />
                                                <Button size="sm" variant="ghost" icon={Bold} onClick={() => insertAtCaret("*", "*")} title="Bold" aria-label="Bold" />
                                                <Button size="sm" variant="ghost" icon={Italic} onClick={() => insertAtCaret("_", "_")} title="Italic" aria-label="Italic" />
                                                <Button size="sm" variant="ghost" icon={Strikethrough} onClick={() => insertAtCaret("~", "~")} title="Strikethrough" aria-label="Strikethrough" />
                                                <Button size="sm" variant="ghost" icon={Code} onClick={() => insertAtCaret("```", "```")} title="Monospace" aria-label="Monospace" />
                                                <VariableMenu columns={columns} onPick={addBodyVariable} keepsFocus />
                                            </div>
                                            <IssueLines items={of("body")} />
                                        </div>

                                        {(vars.length > 0 || headerVar !== undefined) && (
                                            <div className="space-y-3 rounded-xl border p-3" style={{ borderColor: "var(--line)" }}>
                                                <div>
                                                    <p className="text-[13px] font-semibold text-fg">Variable samples</p>
                                                    <p className="text-[11.5px] leading-relaxed text-fg-3">
                                                        Add a sample for each variable so Meta can review your template. Samples are only used for review and aren&apos;t sent to your customers, so don&apos;t use real customer details. The second box picks
                                                        which lead data fills it in campaigns.
                                                    </p>
                                                </div>
                                                {headerVar !== undefined && t.mediaSample === "NONE" && (
                                                    <div className="space-y-2">
                                                        <p className="text-[12px] font-semibold text-fg-3">Header</p>
                                                        {sampleRow("header", headerVar, t.headerSample, (v) => set({ headerSample: v }), `header:${headerVar}`)}
                                                    </div>
                                                )}
                                                <IssueLines items={of("samples").filter((i) => i.rule !== "sample_required")} />
                                                {vars.length > 0 && (
                                                    <div className="space-y-2">
                                                        <p className="text-[12px] font-semibold text-fg-3">Body</p>
                                                        {vars.map((v) => sampleRow(`body:${v}`, v, t.samples[v] ?? "", (value) => setT((x) => ({ ...x, samples: { ...x.samples, [v]: value } })), `body:${v}`))}
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {lto ? (
                                            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                                                <Labelled label="Offer heading">
                                                    <CountedInput value={t.offerText} max={LIMITS.offerText} placeholder="20% off" aria-label="Offer heading" onChange={(e) => set({ offerText: e.target.value })} />
                                                </Labelled>
                                                <Checkbox className="pb-2" checked={t.offerExpires} onChange={(offerExpires) => set({ offerExpires })} label="Show when the offer ends" />
                                                <div className="sm:col-span-2">
                                                    <IssueLines items={[...of("offer"), ...of("footer")]} />
                                                </div>
                                            </div>
                                        ) : (
                                            <Labelled label="Footer" optional>
                                                <CountedInput value={t.footer} max={LIMITS.footer} placeholder="Reply STOP to opt out" aria-label="Footer" onChange={(e) => set({ footer: e.target.value })} />
                                                <IssueLines items={[...of("footer"), ...of("category")]} />
                                            </Labelled>
                                        )}
                                    </Section>

                                    {!permission && (
                                        <Section
                                            title="Buttons"
                                            text={
                                                lto
                                                    ? "A limited-time offer takes a copy code button and website buttons."
                                                    : "Buttons let customers respond or take action. You can add up to 10. If you add more than 3, they appear in a list."
                                            }
                                        >
                                            <DropdownMenu modal={false}>
                                                <DropdownMenuTrigger asChild>
                                                    <Button size="sm" disabled={full} title={full ? "Button limit reached. Delete a button first." : undefined}>
                                                        + Add button
                                                    </Button>
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent align="start" className="w-[250px]" style={{ background: "rgb(var(--surface))" }}>
                                                    {!lto && (
                                                        <>
                                                            <DropdownMenuLabel className="text-[11px] font-semibold text-fg-3">Quick reply buttons</DropdownMenuLabel>
                                                            <DropdownMenuItem onSelect={() => addButton(blankButton("QUICK_REPLY"))}>Custom</DropdownMenuItem>
                                                            {t.category === "MARKETING" && (
                                                                <DropdownMenuItem disabled={t.buttons.some((b) => b.type === "QUICK_REPLY" && b.text === "Stop promotions")} onSelect={() => addButton({ type: "QUICK_REPLY", text: "Stop promotions" })}>
                                                                    Marketing opt-out
                                                                </DropdownMenuItem>
                                                            )}
                                                            <DropdownMenuSeparator />
                                                        </>
                                                    )}
                                                    <DropdownMenuLabel className="text-[11px] font-semibold text-fg-3">Call to action buttons</DropdownMenuLabel>
                                                    {(Object.keys(ACTION_LABELS) as (keyof typeof ACTION_LABELS)[]).filter(offered).map((type) => (
                                                        <DropdownMenuItem key={type} disabled={!canAdd(type)} onSelect={() => addButton(blankButton(type))}>
                                                            <span className="flex w-full items-center justify-between gap-2">
                                                                {ACTION_LABELS[type]}
                                                                <span className="text-[10.5px] text-fg-3">{canAdd(type) ? `${limitOf[type]} max` : "limit reached"}</span>
                                                            </span>
                                                        </DropdownMenuItem>
                                                    ))}
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                            {full && <p className="text-[12px] text-fg-3">Button limit reached. To add a different one, delete a button first.</p>}
                                            {group(true).length > 0 && (
                                                <div className="space-y-2">
                                                    <p className="text-[12.5px] font-semibold text-fg">
                                                        Quick reply <span className="font-normal text-fg-3">· Optional</span>
                                                    </p>
                                                    {rows(true)}
                                                </div>
                                            )}
                                            {group(false).length > 0 && (
                                                <div className="space-y-2">
                                                    <p className="text-[12.5px] font-semibold text-fg">
                                                        Call to action <span className="font-normal text-fg-3">· Optional</span>
                                                    </p>
                                                    {rows(false)}
                                                </div>
                                            )}
                                            {websiteButtons && (
                                                <Checkbox
                                                    checked={t.linkTracking}
                                                    onChange={(linkTracking) => set({ linkTracking })}
                                                    label="Use Meta's link tracking to report website clicks"
                                                    description="Turn it off if you don't want Meta to rewrite your links. You then won't see click numbers."
                                                />
                                            )}
                                            <IssueLines items={of("buttons")} />
                                        </Section>
                                    )}
                                    {permission && <IssueLines items={of("buttons")} />}
                                </>
                            )}

                            <Section title="Message validity period" text="How long Meta keeps trying to deliver. A message that isn't delivered in time is dropped and not charged.">
                                <div className="flex items-center justify-between gap-4">
                                    <div className="min-w-0">
                                        <p className="text-[13px] font-medium text-fg">Set a custom validity period</p>
                                        <p className="text-[12px] text-fg-3">
                                            Without one, WhatsApp&apos;s standard period applies.
                                            {t.category === "MARKETING" ? " For marketing, Meta applies a custom period only on its Marketing Messages API." : ""}
                                        </p>
                                    </div>
                                    <Toggle label="Set a custom validity period" checked={t.ttlSeconds !== null} onChange={(on) => set({ ttlSeconds: on ? ttlChoices[t.category === "MARKETING" ? 1 : 5] : null })} />
                                </div>
                                {t.ttlSeconds !== null && (
                                    <div className="max-w-[220px]">
                                        <Select
                                            value={String(t.ttlSeconds)}
                                            aria-label="Validity period"
                                            onChange={(e) => set({ ttlSeconds: Number(e.target.value) })}
                                            options={[...new Set([...ttlChoices, t.ttlSeconds])].sort((a, b) => a - b).map((s) => ({ value: String(s), label: duration(s) }))}
                                        />
                                    </div>
                                )}
                                <IssueLines items={of("ttl")} />
                            </Section>
                        </>
                    )}
                </div>

                <div className="min-w-0 xl:sticky xl:top-4 xl:self-start">
                    <div className="mx-auto max-w-[380px]">
                        <p className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-fg">
                            <Eye size={12} /> Template preview
                        </p>
                        <WaPreview {...preview} />
                        {step === 1 ? (
                            <div className="mt-3 space-y-2 text-[12px]">
                                <div>
                                    <p className="font-semibold text-fg">This template is good for</p>
                                    <p className="text-fg-3">{about.good}</p>
                                </div>
                                <div>
                                    <p className="font-semibold text-fg">Areas you can customise</p>
                                    <p className="text-fg-3">{about.areas}</p>
                                </div>
                            </div>
                        ) : (
                            <p className="mt-2 text-[11.5px] text-fg-3">{auth ? "The code shown is an example." : "Shown with your samples. Each lead gets their own values."}</p>
                        )}
                        {step === 2 && !auth && <CopyCheck draft={draft} />}
                    </div>
                </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4" style={{ borderColor: "var(--line)" }}>
                {step === 1 ? (
                    <>
                        <Button onClick={() => (setT(blank()), setTouched(false))}>Discard</Button>
                        <Button variant="primary" onClick={() => goTo(2)}>
                            Next
                        </Button>
                    </>
                ) : (
                    <>
                        <Button disabled={busy !== ""} onClick={() => (isEditing ? onCancelEdit?.() : goTo(1))}>
                            {isEditing ? "Cancel" : "Previous"}
                        </Button>
                        <p className="order-last w-full min-w-0 text-[12px] text-fg-3 sm:order-none sm:w-auto sm:flex-1 sm:text-right">
                            {errors.length ? (
                                <>
                                    <span className="font-medium text-danger">
                                        {errors.length} thing{errors.length === 1 ? "" : "s"} to fix:
                                    </span>{" "}
                                    {errors[0].message}
                                    {!touched && (
                                        <button type="button" className="ml-1 underline" onClick={() => setTouched(true)}>
                                            Mark them
                                        </button>
                                    )}
                                </>
                            ) : (
                                "Ready to submit"
                            )}
                        </p>
                        <Button variant="primary" icon={Send} loading={busy === "submit"} disabled={busy !== "" || errors.length > 0} title={errors.length ? "Fix the items marked in red first" : undefined} onClick={submit}>
                            {busy === "submit" ? "Sending to Meta…" : "Submit for review"}
                        </Button>
                    </>
                )}
            </div>
        </Card>
    );
}
