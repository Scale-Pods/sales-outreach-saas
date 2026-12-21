"use client";

import { useMemo, useRef, useState } from "react";
import { Bold, Braces, Code, FileText, Image as ImageIcon, Italic, Link2, MessageSquareReply, Phone, Plus, Send, Strikethrough, TriangleAlert, Upload, Video, X } from "lucide-react";
import { Badge, Button, Card, Field, Input, Select, cx, toast } from "@/components/saas/ui";
import {
    LIMITS,
    autofillVariable,
    checkTemplate,
    fillVariables,
    nextVariable,
    previewHtml,
    variableCount,
    wordCount,
    minWordsFor,
    variablesIn,
    type HeaderFormat,
    type TemplateButton,
    type TemplateDraft,
} from "@/lib/whatsapp/template-rules";

/**
 * Template builder like Meta's: header (text or media), body with formatting and {{n}} variables
 * (typing {{ fills in the next number and adds its sample box), footer, buttons, live checks against
 * Meta's rules, and a WhatsApp-style preview. Submits to Meta for review.
 */
const ACCENT = "#10B981";
const LANGUAGES = [
    { value: "en", label: "English" },
    { value: "en_US", label: "English (US)" },
    { value: "en_GB", label: "English (UK)" },
    { value: "hi", label: "Hindi" },
    { value: "es", label: "Spanish" },
    { value: "pt_BR", label: "Portuguese (Brazil)" },
    { value: "ar", label: "Arabic" },
    { value: "fr", label: "French" },
    { value: "de", label: "German" },
    { value: "id", label: "Indonesian" },
];
const CATEGORY_HELP = {
    MARKETING: "Introductions, offers, follow-ups, demos, news. Most sales outreach is Marketing.",
    UTILITY: "Only about something the person already started: a booked meeting, an order, their account. No selling.",
};
const HEADER_OPTIONS: { value: HeaderFormat; label: string; icon: any }[] = [
    { value: "NONE", label: "None", icon: X },
    { value: "TEXT", label: "Text", icon: FileText },
    { value: "IMAGE", label: "Image", icon: ImageIcon },
    { value: "VIDEO", label: "Video", icon: Video },
    { value: "DOCUMENT", label: "Document", icon: FileText },
];
const ACCEPT: Record<string, string> = { IMAGE: "image/jpeg,image/png", VIDEO: "video/mp4", DOCUMENT: "application/pdf" };

type Media = { handle: string; path: string; mime: string; filename: string; previewUrl?: string };
type State = Omit<TemplateDraft, "headerMediaHandle"> & { media: Media | null };

const blank = (): State => ({
    name: "",
    category: "MARKETING",
    language: "en",
    headerFormat: "NONE",
    headerText: "",
    media: null,
    body: "",
    samples: [],
    footer: "",
    buttons: [],
});

export function TemplateBuilder({ onSubmitted }: { onSubmitted: (templates: any[]) => void }) {
    const [t, setT] = useState<State>(blank);
    const [busy, setBusy] = useState<"" | "upload" | "submit">("");
    const [touched, setTouched] = useState(false);
    const bodyRef = useRef<HTMLTextAreaElement>(null);
    const set = (p: Partial<State>) => setT((x) => ({ ...x, ...p }));

    const draft: TemplateDraft = { ...t, name: t.name ? (t.name.startsWith("sales_") ? t.name : `sales_${t.name}`) : "", headerMediaHandle: t.media?.handle ?? null };
    const issues = useMemo(() => checkTemplate(draft), [JSON.stringify(draft)]); // eslint-disable-line react-hooks/exhaustive-deps
    const errors = issues.filter((i) => i.level === "error");
    const n = variableCount(t.body);

    // keep one sample box per variable
    const setBody = (body: string) => {
        const count = variableCount(body);
        setT((x) => ({ ...x, body, samples: Array.from({ length: count }, (_, i) => x.samples[i] ?? "") }));
    };
    const onBodyChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const el = e.target;
        const filled = autofillVariable(el.value, el.selectionStart ?? el.value.length);
        if (filled) {
            setBody(filled.text);
            requestAnimationFrame(() => el.setSelectionRange(filled.caret, filled.caret));
        } else setBody(el.value);
    };
    const insertAtCaret = (before: string, after = "") => {
        const el = bodyRef.current;
        const start = el?.selectionStart ?? t.body.length;
        const end = el?.selectionEnd ?? t.body.length;
        const text = t.body.slice(0, start) + before + t.body.slice(start, end) + after + t.body.slice(end);
        setBody(text);
        requestAnimationFrame(() => {
            el?.focus();
            const pos = end + before.length + after.length;
            el?.setSelectionRange(pos, pos);
        });
    };
    const addVariable = () => insertAtCaret(`{{${nextVariable(t.body)}}}`);

    const upload = async (file: File) => {
        setBusy("upload");
        try {
            const fd = new FormData();
            fd.append("format", t.headerFormat);
            fd.append("file", file);
            const res = await fetch("/api/integrations/whatsapp/templates/media", { method: "POST", body: fd });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
            set({ media: { ...j, previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined } });
        } catch (e: any) {
            toast("Couldn't upload the sample", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };

    const submit = async () => {
        setTouched(true);
        if (errors.length) return toast("Fix the highlighted items first", { description: errors[0].message, tone: "error" });
        setBusy("submit");
        try {
            const res = await fetch("/api/integrations/whatsapp/templates", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    builder: true,
                    name: draft.name,
                    category: t.category,
                    language: t.language,
                    headerFormat: t.headerFormat,
                    headerText: t.headerFormat === "TEXT" ? t.headerText : undefined,
                    headerMedia: t.media ? { handle: t.media.handle, path: t.media.path, mime: t.media.mime } : null,
                    body: t.body,
                    samples: t.samples,
                    footer: t.footer || undefined,
                    buttons: t.buttons,
                }),
            });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
            toast("Template sent to Meta for review", { description: "Approval usually takes minutes, sometimes up to a day. Check status to update it." });
            onSubmitted(j.templates || []);
            setT(blank());
            setTouched(false);
        } catch (e: any) {
            toast("Meta didn't accept it", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };

    const fieldIssues = (f: string) => issues.filter((i) => i.field === f && (touched || i.level === "warning" || f === "body" || f === "samples"));
    const IssueLines = ({ f }: { f: string }) => (
        <>
            {fieldIssues(f).map((i, k) => (
                <p key={k} className={cx("mt-1 flex items-start gap-1 text-[11.5px]", i.level === "error" ? "text-danger" : "text-warning")}>
                    <TriangleAlert size={12} className="mt-[2px] shrink-0" /> {i.message}
                </p>
            ))}
        </>
    );
    const setButton = (i: number, b: TemplateButton) => set({ buttons: t.buttons.map((x, j) => (j === i ? b : x)) });
    const words = wordCount(t.body);
    const varsUsed = variablesIn(t.body).length;

    return (
        <Card title="New template" description="Built like Meta's editor, with Meta's rules checked as you type." icon={Plus} accent={ACCENT}>
            <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
                <div className="space-y-4">
                    <div className="grid gap-3 md:grid-cols-3">
                        <Field label="Name" required hint="Lowercase, numbers and _. sales_ is added for you.">
                            <Input mono value={t.name} maxLength={60} placeholder="intro_offer" onChange={(e) => set({ name: e.target.value.toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "") })} />
                            <IssueLines f="name" />
                        </Field>
                        <Field label="Category" hint={CATEGORY_HELP[t.category]}>
                            <Select value={t.category} onChange={(e) => set({ category: e.target.value as State["category"] })} options={[{ value: "MARKETING", label: "Marketing" }, { value: "UTILITY", label: "Utility" }]} />
                            <IssueLines f="category" />
                        </Field>
                        <Field label="Language">
                            <Select value={t.language} onChange={(e) => set({ language: e.target.value })} options={LANGUAGES} />
                        </Field>
                    </div>

                    <Field label="Header" hint="Optional. Text, or an image, video or document shown above the message.">
                        <div className="flex flex-wrap gap-1.5">
                            {HEADER_OPTIONS.map((o) => (
                                <Button key={o.value} size="sm" variant={t.headerFormat === o.value ? "primary" : "ghost"} icon={o.icon} onClick={() => set({ headerFormat: o.value, media: null })}>
                                    {o.label}
                                </Button>
                            ))}
                        </div>
                        {t.headerFormat === "TEXT" && (
                            <div className="mt-2">
                                <Input value={t.headerText} maxLength={LIMITS.header} placeholder="A short line, no variables" onChange={(e) => set({ headerText: e.target.value })} />
                                <p className="mt-1 text-right text-[11px] text-fg-3">{(t.headerText || "").length}/{LIMITS.header}</p>
                            </div>
                        )}
                        {["IMAGE", "VIDEO", "DOCUMENT"].includes(t.headerFormat) && (
                            <div className="mt-2 flex items-center gap-2">
                                {t.media ? (
                                    <span className="glass-inset flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12.5px] text-fg">
                                        {t.media.filename}
                                        <button type="button" onClick={() => set({ media: null })} title="Remove">
                                            <X size={13} />
                                        </button>
                                    </span>
                                ) : (
                                    <label className="sp-btn sp-btn-secondary cursor-pointer" title="Meta reviews this sample. The same file is sent with every message.">
                                        <Upload size={14} /> {busy === "upload" ? "Uploading…" : `Upload ${t.headerFormat.toLowerCase()}`}
                                        <input type="file" accept={ACCEPT[t.headerFormat]} className="hidden" disabled={busy === "upload"} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                                    </label>
                                )}
                            </div>
                        )}
                        <IssueLines f="header" />
                    </Field>

                    <Field
                        label="Body"
                        required
                        hint="Type {{ to add the next variable. *bold* _italic_ ~strike~ ```mono```"
                        aside={
                            <span className={cx("text-[11px]", varsUsed && words + varsUsed < minWordsFor(varsUsed) ? "text-danger" : "text-fg-3")} title="Meta asks for at least 3 words per variable, plus one.">
                                {t.body.length}/{LIMITS.body} · {words} words · {n} variable{n === 1 ? "" : "s"}
                            </span>
                        }
                    >
                        <div className="mb-1.5 flex flex-wrap gap-1">
                            <Button size="sm" variant="ghost" icon={Bold} onClick={() => insertAtCaret("*", "*")} title="Bold" />
                            <Button size="sm" variant="ghost" icon={Italic} onClick={() => insertAtCaret("_", "_")} title="Italic" />
                            <Button size="sm" variant="ghost" icon={Strikethrough} onClick={() => insertAtCaret("~", "~")} title="Strikethrough" />
                            <Button size="sm" variant="ghost" icon={Code} onClick={() => insertAtCaret("```", "```")} title="Monospace" />
                            <Button size="sm" variant="ghost" icon={Braces} onClick={addVariable}>
                                Add variable
                            </Button>
                        </div>
                        <textarea
                            className="sp-input"
                            ref={bodyRef}
                            rows={7}
                            value={t.body}
                            maxLength={LIMITS.body}
                            onChange={onBodyChange}
                            placeholder={"Hi {{1}}, I noticed {{2}} and thought this might help your team.\n\nReply anytime and we'll be happy to help.\n\nBest regards,\nScalePods"}
                        />
                        <IssueLines f="body" />
                    </Field>

                    {n > 0 && (
                        <div className="glass-inset space-y-2 rounded-xl p-3">
                            <p className="text-[12.5px] font-semibold text-fg">Samples for Meta's review</p>
                            <p className="text-[11.5px] text-fg-3">Meta only uses these to review the template; customers never see them. Use realistic values, no real customer data.</p>
                            {t.samples.map((v, i) => (
                                <div key={i} className="flex items-center gap-2">
                                    <span className="w-12 shrink-0 font-mono text-[12px] text-fg-3">{`{{${i + 1}}}`}</span>
                                    <Input value={v} maxLength={200} placeholder={i === 0 ? "Priya" : "a sample value"} onChange={(e) => set({ samples: t.samples.map((x, j) => (j === i ? e.target.value : x)) })} />
                                </div>
                            ))}
                            <IssueLines f="samples" />
                        </div>
                    )}

                    <Field label="Footer" hint="Optional grey line under the message, e.g. Reply STOP to opt out.">
                        <Input value={t.footer} maxLength={LIMITS.footer} placeholder="Reply STOP to opt out" onChange={(e) => set({ footer: e.target.value })} />
                        <IssueLines f="footer" />
                    </Field>

                    <Field label="Buttons" hint="Optional. Quick replies send their text back to you; website and call buttons open a link or dial.">
                        <div className="space-y-2">
                            {t.buttons.map((b, i) => (
                                <div key={i} className="flex flex-wrap items-center gap-2">
                                    <Badge tone="slate">{b.type === "QUICK_REPLY" ? "Quick reply" : b.type === "URL" ? "Website" : "Call"}</Badge>
                                    <Input className="w-[180px]" value={b.text} maxLength={LIMITS.buttonText} placeholder="Button text" onChange={(e) => setButton(i, { ...b, text: e.target.value } as TemplateButton)} />
                                    {b.type === "URL" && <Input className="min-w-[220px] flex-1" value={b.url} placeholder="https://scalepods.co" onChange={(e) => setButton(i, { ...b, url: e.target.value })} />}
                                    {b.type === "PHONE_NUMBER" && <Input className="w-[180px]" value={b.phone_number} placeholder="+919876543210" onChange={(e) => setButton(i, { ...b, phone_number: e.target.value })} />}
                                    <Button size="sm" variant="ghost" icon={X} onClick={() => set({ buttons: t.buttons.filter((_, j) => j !== i) })} title="Remove" />
                                </div>
                            ))}
                            {t.buttons.length < LIMITS.buttons && (
                                <div className="flex flex-wrap gap-1.5">
                                    <Button size="sm" variant="ghost" icon={MessageSquareReply} onClick={() => set({ buttons: [...t.buttons, { type: "QUICK_REPLY", text: "" }] })}>
                                        Quick reply
                                    </Button>
                                    <Button size="sm" variant="ghost" icon={Link2} onClick={() => set({ buttons: [...t.buttons, { type: "URL", text: "Visit website", url: "" }] })}>
                                        Website
                                    </Button>
                                    <Button size="sm" variant="ghost" icon={Phone} onClick={() => set({ buttons: [...t.buttons, { type: "PHONE_NUMBER", text: "Call us", phone_number: "" }] })}>
                                        Call
                                    </Button>
                                </div>
                            )}
                            <IssueLines f="buttons" />
                        </div>
                    </Field>

                    <div className="flex items-center justify-between gap-3 border-t pt-3" style={{ borderColor: "var(--line)" }}>
                        <span className="text-[12px] text-fg-3">{errors.length ? `${errors.length} thing${errors.length === 1 ? "" : "s"} to fix before submitting` : "Ready to submit"}</span>
                        <Button variant="primary" icon={Send} loading={busy === "submit"} disabled={busy !== ""} onClick={submit}>
                            Submit for review
                        </Button>
                    </div>
                </div>

                <div className="lg:sticky lg:top-4 lg:self-start">
                    <p className="mb-2 text-[12px] font-semibold text-fg-3">Preview</p>
                    <TemplatePreview t={t} />
                </div>
            </div>
        </Card>
    );
}

/** WhatsApp-style bubble showing the template with its samples filled in. */
export function TemplatePreview({ t, values }: { t: Pick<State, "headerFormat" | "headerText" | "media" | "body" | "samples" | "footer" | "buttons">; values?: string[] }) {
    const filled = fillVariables(t.body, values ?? t.samples);
    return (
        <div className="rounded-2xl p-3" style={{ background: "rgba(16,185,129,0.08)" }}>
            <div className="overflow-hidden rounded-xl text-[13px] leading-relaxed shadow-sm" style={{ background: "var(--surface-1, #fff)" }}>
                {t.headerFormat === "IMAGE" && (t.media?.previewUrl ? <img src={t.media.previewUrl} alt="" className="max-h-44 w-full object-cover" /> : <div className="flex h-28 items-center justify-center text-fg-3"><ImageIcon size={28} /></div>)}
                {t.headerFormat === "VIDEO" && <div className="flex h-28 items-center justify-center text-fg-3"><Video size={28} /></div>}
                {t.headerFormat === "DOCUMENT" && <div className="flex items-center gap-2 px-3 pt-3 text-fg-3"><FileText size={18} /> {t.media?.filename || "document.pdf"}</div>}
                <div className="px-3 py-2">
                    {t.headerFormat === "TEXT" && t.headerText && <p className="mb-1 font-semibold text-fg">{t.headerText}</p>}
                    {t.body ? <p className="text-fg" dangerouslySetInnerHTML={{ __html: previewHtml(filled) }} /> : <p className="text-fg-3">Your message shows here.</p>}
                    {t.footer && <p className="mt-1 text-[11.5px] text-fg-3">{t.footer}</p>}
                </div>
                {t.buttons.map((b, i) => (
                    <div key={i} className="flex items-center justify-center gap-1.5 border-t py-2 text-[12.5px]" style={{ borderColor: "var(--line)", color: "#0ea5e9" }}>
                        {b.type === "URL" ? <Link2 size={13} /> : b.type === "PHONE_NUMBER" ? <Phone size={13} /> : <MessageSquareReply size={13} />}
                        {b.text || "Button"}
                    </div>
                ))}
            </div>
        </div>
    );
}
