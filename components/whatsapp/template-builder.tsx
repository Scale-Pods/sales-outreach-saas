"use client";

import { useEffect, useRef, useState } from "react";
import { Bold, Braces, Code, FileText, Image as ImageIcon, Info, Italic, Link2, Loader2, MessageSquareReply, Phone, Plus, Send, Strikethrough, TriangleAlert, Upload, Video, X } from "lucide-react";
import { Button, Callout, Card, Field, Input, Select, cx, toast } from "@/components/saas/ui";
import { WaPreview } from "@/components/whatsapp/wa-preview";
import { orderButtons } from "@/lib/whatsapp/meta-template";
import {
    LIMITS,
    MEDIA_RULES,
    autofillVariable,
    checkTemplate,
    fillVariables,
    nextVariable,
    variableCount,
    wordCount,
    type HeaderFormat,
    type Issue,
    type TemplateButton,
    type TemplateDraft,
} from "@/lib/whatsapp/template-rules";

/**
 * Template builder like Meta's: header (text or media, dragged in or picked), body with formatting
 * and {{n}} variables (typing {{ fills in the next number and adds its sample box), footer, buttons,
 * checks against Meta's rules as you type, and a preview drawn like WhatsApp. Submits for review.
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
    MARKETING: "Introductions, offers, follow-ups, demos and news. Most sales outreach is Marketing.",
    UTILITY: "Only about something the person already started, like a booked meeting or their account. No selling.",
};
const HEADER_OPTIONS: { value: HeaderFormat; label: string; icon: any }[] = [
    { value: "NONE", label: "None", icon: X },
    { value: "TEXT", label: "Text", icon: FileText },
    { value: "IMAGE", label: "Image", icon: ImageIcon },
    { value: "VIDEO", label: "Video", icon: Video },
    { value: "DOCUMENT", label: "Document", icon: FileText },
];
const BUTTON_LABEL = { QUICK_REPLY: "Quick reply", URL: "Website", PHONE_NUMBER: "Call" } as const;
const SUBMIT_TIMEOUT_MS = 60_000;

type MediaFormat = keyof typeof MEDIA_RULES;
type Media = { handle: string; path: string; mime: string; filename: string; previewUrl?: string };
type State = Omit<TemplateDraft, "headerMediaHandle" | "existing"> & { media: Media | null };

const blank = (): State => ({ name: "", category: "MARKETING", language: "en", headerFormat: "NONE", headerText: "", media: null, body: "", samples: [], footer: "", buttons: [] });

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
    return j as T;
}

function IssueLines({ items }: { items: Issue[] }) {
    if (!items.length) return null;
    return (
        <div className="mt-1.5 space-y-1">
            {items.map((i, k) => (
                <p key={k} className={cx("flex items-start gap-1.5 text-[12px] leading-snug", i.level === "error" ? "text-danger" : i.level === "warning" ? "text-warning" : "text-fg-3")}>
                    {i.level === "tip" ? <Info size={12} className="mt-[2px] shrink-0" /> : <TriangleAlert size={12} className="mt-[2px] shrink-0" />}
                    <span>{i.message}</span>
                </p>
            ))}
        </div>
    );
}

/** Drag a file in, or click to pick one. Checks type and size before uploading. */
function MediaDrop({ format, media, busy, onFile, onClear }: { format: MediaFormat; media: Media | null; busy: boolean; onFile: (f: File) => void; onClear: () => void }) {
    const [over, setOver] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const rule = MEDIA_RULES[format];
    if (media) {
        return (
            <div className="glass-inset flex items-center gap-3 rounded-xl p-2.5">
                {media.previewUrl && format === "IMAGE" ? (
                    <img src={media.previewUrl} alt="" width={48} height={48} loading="lazy" decoding="async" className="h-12 w-12 shrink-0 rounded-md object-cover" />
                ) : (
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-tint/[0.06] text-fg-3">{format === "VIDEO" ? <Video size={18} /> : <FileText size={18} />}</span>
                )}
                <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-fg">{media.filename}</p>
                    <p className="text-[11.5px] text-fg-3">Uploaded. Meta reviews this file, and every message sends it.</p>
                </div>
                <Button size="sm" variant="ghost" icon={X} onClick={onClear} aria-label="Remove file" />
            </div>
        );
    }
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={() => !busy && input.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !busy && input.current?.click()}
            onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f && !busy) onFile(f);
            }}
            className={cx(
                "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center transition-colors",
                over ? "border-brand bg-brand/5" : "hover:bg-tint/[0.03]",
                busy && "pointer-events-none opacity-70",
            )}
            style={over ? undefined : { borderColor: "var(--line)" }}
        >
            {busy ? <Loader2 size={20} className="animate-spin text-fg-3" /> : <Upload size={20} className="text-fg-3" />}
            <p className="text-[13px] font-medium text-fg">{busy ? "Uploading to Meta…" : `Drag a ${format.toLowerCase()} here, or click to choose`}</p>
            <p className="text-[11.5px] text-fg-3">{rule.label}</p>
            <input ref={input} type="file" accept={rule.accept} className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        </div>
    );
}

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
};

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
    const [busy, setBusy] = useState<"" | "upload" | "submit">("");
    const [touched, setTouched] = useState(false);
    const bodyRef = useRef<HTMLTextAreaElement>(null);
    const set = (p: Partial<State>) => setT((x) => ({ ...x, ...p }));

    useEffect(() => {
        if (!editing) {
            setT(blank());
            setTouched(false);
            return;
        }
        setT({
            name: editing.name,
            category: editing.category,
            language: editing.language,
            headerFormat: editing.headerFormat,
            headerText: editing.headerText,
            media: null,
            body: editing.body,
            samples: Array.from({ length: variableCount(editing.body) }, (_, i) => editing.samples[i] ?? ""),
            footer: editing.footer,
            buttons: editing.buttons,
        });
        setTouched(false);
    }, [editing]);

    const isEditing = Boolean(editing);
    const isApprovedEdit = Boolean(editing && editing.status.toUpperCase() === "APPROVED");
    const fullName = isEditing ? editing!.name : t.name ? (t.name.startsWith("sales_") ? t.name : `sales_${t.name}`) : "";
    const filteredExisting = isEditing ? (existing ?? []).filter((e) => e.name !== editing!.name) : existing;
    const draft: TemplateDraft = { ...t, name: fullName, headerMediaHandle: t.media?.handle ?? null, existing: filteredExisting };
    const issues = checkTemplate(draft);
    const errors = issues.filter((i) => i.level === "error");
    // name and header errors show after the first submit; body, sample and other notes show as you type
    const of = (f: Issue["field"]) => issues.filter((i) => i.field === f && (touched || i.level !== "error" || f === "body" || f === "samples"));
    const n = variableCount(t.body);
    const words = wordCount(t.body);

    const setBody = (body: string) => setT((x) => ({ ...x, body, samples: Array.from({ length: variableCount(body) }, (_, i) => x.samples[i] ?? "") }));
    const onBodyChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const el = e.target;
        const filled = autofillVariable(el.value, el.selectionStart ?? el.value.length);
        if (!filled) return setBody(el.value);
        setBody(filled.text);
        requestAnimationFrame(() => el.setSelectionRange(filled.caret, filled.caret));
    };
    const insertAtCaret = (before: string, after = "") => {
        const el = bodyRef.current;
        const start = el?.selectionStart ?? t.body.length;
        const end = el?.selectionEnd ?? t.body.length;
        setBody(t.body.slice(0, start) + before + t.body.slice(start, end) + after + t.body.slice(end));
        requestAnimationFrame(() => {
            el?.focus();
            const pos = end + before.length + after.length;
            el?.setSelectionRange(pos, pos);
        });
    };

    const upload = async (file: File) => {
        const format = t.headerFormat as MediaFormat;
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

    const submit = async () => {
        setTouched(true);
        if (errors.length) return toast("Fix the items marked in red first", { description: errors[0].message, tone: "error" });
        setBusy("submit");
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), SUBMIT_TIMEOUT_MS);
        try {
            const payload = isEditing
                ? {
                      id: editing!.id,
                      connection_id: connectionId ?? undefined,
                      category: t.category,
                      headerFormat: t.headerFormat,
                      headerText: t.headerFormat === "TEXT" ? t.headerText : undefined,
                      headerMedia: t.media ? { handle: t.media.handle, path: t.media.path, mime: t.media.mime } : null,
                      body: t.body,
                      samples: t.samples,
                      footer: t.footer || undefined,
                      buttons: t.buttons,
                  }
                : {
                      builder: true,
                      connection_id: connectionId ?? undefined,
                      name: fullName,
                      category: t.category,
                      language: t.language,
                      headerFormat: t.headerFormat,
                      headerText: t.headerFormat === "TEXT" ? t.headerText : undefined,
                      headerMedia: t.media ? { handle: t.media.handle, path: t.media.path, mime: t.media.mime } : null,
                      body: t.body,
                      samples: t.samples,
                      footer: t.footer || undefined,
                      buttons: t.buttons,
                  };
            const res = await fetch("/api/integrations/whatsapp/templates", {
                method: isEditing ? "PATCH" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal: ctl.signal,
            });
            const j = (await res.json().catch(() => ({}))) as { templates?: any[]; error?: string };
            if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
            toast(isEditing ? "Template edit sent to Meta" : "Template sent to Meta for review", {
                description: isEditing
                    ? "The updated template is now In review. Meta usually decides within 24 hours."
                    : "Meta decides within 24 hours. The status here updates every few minutes.",
            });
            onSubmitted(j.templates || []);
            if (isEditing && onCancelEdit) onCancelEdit();
            setT(blank());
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

    const setButton = (i: number, b: TemplateButton) => set({ buttons: t.buttons.map((x, j) => (j === i ? b : x)) });
    const addButton = (b: TemplateButton) => set({ buttons: [...t.buttons, b] });
    const counts = { url: t.buttons.filter((b) => b.type === "URL").length, call: t.buttons.filter((b) => b.type === "PHONE_NUMBER").length };

    return (
        <Card
            title={isEditing ? `Edit template: ${editing!.name}` : "New template"}
            description={
                isEditing
                    ? "Name and language can't be changed on Meta. Submitting replaces the entire template and sends it back to review."
                    : "Laid out like Meta's editor. Red marks are Meta's own rules; amber and grey notes are advice."
            }
            icon={Plus}
            accent={ACCENT}
            actions={
                isEditing && onCancelEdit ? (
                    <Button size="sm" variant="ghost" onClick={onCancelEdit}>
                        Cancel edit
                    </Button>
                ) : undefined
            }
        >
            {isEditing && (
                <div className="mb-4">
                    <Callout tone="amber" title="Meta's template edit limits">
                        {isApprovedEdit
                            ? "Approved templates can be edited once per 24 hours and up to 10 times per 30 days. Category cannot be changed. The template goes back to In review (up to 24 hours)."
                            : "Rejected templates have no edit limit and can change category. The edited template goes back to In review (up to 24 hours)."}
                    </Callout>
                </div>
            )}
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
                <div className="min-w-0 space-y-5">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <Field label="Name" required hint={isEditing ? "Name cannot be changed on an edit." : "Lowercase letters, numbers and _. sales_ is added for you."}>
                            <Input mono disabled={isEditing} value={t.name} maxLength={60} placeholder="intro_offer" onChange={(e) => set({ name: e.target.value.toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "") })} />
                            <IssueLines items={of("name")} />
                        </Field>
                        <Field label="Category" hint={isApprovedEdit ? "Category cannot be changed on an approved template." : CATEGORY_HELP[t.category]}>
                            <Select disabled={isApprovedEdit} value={t.category} onChange={(e) => set({ category: e.target.value as State["category"] })} options={[{ value: "MARKETING", label: "Marketing" }, { value: "UTILITY", label: "Utility" }]} />
                        </Field>
                        <Field label="Language" hint={isEditing ? "Language cannot be changed on an edit." : undefined}>
                            <Select disabled={isEditing} value={t.language} onChange={(e) => set({ language: e.target.value })} options={LANGUAGES} />
                        </Field>
                    </div>
                    <IssueLines items={of("category")} />

                    <Field label="Header" hint="Optional. A short line, or an image, video or document above the message.">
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
                                <p className="mt-1 text-right text-[11px] text-fg-3">
                                    {(t.headerText || "").length}/{LIMITS.header}
                                </p>
                            </div>
                        )}
                        {t.headerFormat in MEDIA_RULES && (
                            <div className="mt-2">
                                <MediaDrop format={t.headerFormat as MediaFormat} media={t.media} busy={busy === "upload"} onFile={upload} onClear={() => set({ media: null })} />
                            </div>
                        )}
                        <IssueLines items={of("header")} />
                    </Field>

                    <Field
                        label="Body"
                        required
                        hint="Type {{ to add the next variable. *bold* _italic_ ~strike~ ```mono```"
                        aside={
                            <span>
                                {t.body.length}/{LIMITS.body} · {words} word{words === 1 ? "" : "s"} · {n} variable{n === 1 ? "" : "s"}
                            </span>
                        }
                    >
                        <div className="mb-1.5 flex flex-wrap items-center gap-1">
                            <Button size="sm" variant="ghost" icon={Bold} onClick={() => insertAtCaret("*", "*")} title="Bold" aria-label="Bold" />
                            <Button size="sm" variant="ghost" icon={Italic} onClick={() => insertAtCaret("_", "_")} title="Italic" aria-label="Italic" />
                            <Button size="sm" variant="ghost" icon={Strikethrough} onClick={() => insertAtCaret("~", "~")} title="Strikethrough" aria-label="Strikethrough" />
                            <Button size="sm" variant="ghost" icon={Code} onClick={() => insertAtCaret("```", "```")} title="Monospace" aria-label="Monospace" />
                            <Button size="sm" variant="ghost" icon={Braces} onClick={() => insertAtCaret(`{{${nextVariable(t.body)}}}`)}>
                                Add variable
                            </Button>
                        </div>
                        <textarea
                            ref={bodyRef}
                            className="sp-input min-h-[150px] resize-y"
                            rows={7}
                            value={t.body}
                            maxLength={LIMITS.body}
                            onChange={onBodyChange}
                            placeholder={"Hi {{1}}, I noticed {{2}} and thought we could help your team.\n\nReply anytime and we'll be happy to help.\n\nBest regards,\nScalePods"}
                        />
                        <IssueLines items={of("body")} />
                    </Field>

                    {n > 0 && (
                        <div className="glass-inset space-y-2.5 rounded-xl p-3.5">
                            <div>
                                <p className="text-[13px] font-semibold text-fg">Samples for Meta's review</p>
                                <p className="text-[11.5px] text-fg-3">Meta uses these only to review the template. Customers never see them. Use realistic values, not real customer data.</p>
                            </div>
                            {t.samples.map((v, i) => (
                                <div key={i} className="flex items-center gap-2">
                                    <span className="w-11 shrink-0 font-mono text-[12px] text-fg-3">{`{{${i + 1}}}`}</span>
                                    <Input value={v} maxLength={200} placeholder={i === 0 ? "Priya" : "a sample value"} onChange={(e) => set({ samples: t.samples.map((x, j) => (j === i ? e.target.value : x)) })} />
                                </div>
                            ))}
                            <IssueLines items={of("samples")} />
                        </div>
                    )}

                    <Field label="Footer" hint="Optional grey line under the message, like Reply STOP to opt out." aside={t.footer ? <span>{t.footer.length}/{LIMITS.footer}</span> : undefined}>
                        <Input value={t.footer} maxLength={LIMITS.footer} placeholder="Reply STOP to opt out" onChange={(e) => set({ footer: e.target.value })} />
                        <IssueLines items={of("footer")} />
                    </Field>

                    <Field label="Buttons" hint="Optional, up to 10. Quick replies send their text back to you. Website and call buttons open a link or dial (2 website, 1 call at most).">
                        <div className="space-y-2">
                            {t.buttons.map((b, i) => (
                                <div key={i} className="glass-inset flex flex-col gap-2 rounded-xl p-2.5 sm:flex-row sm:items-center">
                                    <span className="w-[86px] shrink-0 text-[12px] font-medium text-fg-3">{BUTTON_LABEL[b.type]}</span>
                                    <Input className="sm:w-[190px] sm:shrink-0" value={b.text} maxLength={LIMITS.buttonText} placeholder="Button text" onChange={(e) => setButton(i, { ...b, text: e.target.value } as TemplateButton)} />
                                    {b.type === "URL" && <Input className="min-w-0 flex-1" value={b.url} placeholder="https://scalepods.co" onChange={(e) => setButton(i, { ...b, url: e.target.value.trim() })} />}
                                    {b.type === "PHONE_NUMBER" && <Input className="min-w-0 flex-1" value={b.phone_number} placeholder="+919876543210" onChange={(e) => setButton(i, { ...b, phone_number: e.target.value })} />}
                                    {b.type === "QUICK_REPLY" && <span className="hidden flex-1 sm:block" />}
                                    <Button size="sm" variant="ghost" icon={X} className="self-end sm:self-auto" onClick={() => set({ buttons: t.buttons.filter((_, j) => j !== i) })} aria-label="Remove button" />
                                </div>
                            ))}
                            {t.buttons.length < LIMITS.buttons && (
                                <div className="flex flex-wrap gap-1.5">
                                    <Button size="sm" variant="ghost" icon={MessageSquareReply} onClick={() => addButton({ type: "QUICK_REPLY", text: "" })}>
                                        Quick reply
                                    </Button>
                                    <Button size="sm" variant="ghost" icon={Link2} disabled={counts.url >= LIMITS.urlButtons} onClick={() => addButton({ type: "URL", text: "Visit website", url: "" })}>
                                        Website
                                    </Button>
                                    <Button size="sm" variant="ghost" icon={Phone} disabled={counts.call >= LIMITS.phoneButtons} onClick={() => addButton({ type: "PHONE_NUMBER", text: "Call us", phone_number: "" })}>
                                        Call
                                    </Button>
                                </div>
                            )}
                            <IssueLines items={of("buttons")} />
                        </div>
                    </Field>

                    <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: "var(--line)" }}>
                        <span className="min-w-0 text-[12px] text-fg-3">
                            {errors.length ? (
                                <>
                                    <span className="font-medium text-danger">
                                        {errors.length} thing{errors.length === 1 ? "" : "s"} to fix before you can submit:
                                    </span>{" "}
                                    {errors[0].message}
                                    {!touched && errors.length > 1 && (
                                        <button type="button" className="ml-1 underline" onClick={() => setTouched(true)}>
                                            Show all
                                        </button>
                                    )}
                                </>
                            ) : (
                                "Ready to submit"
                            )}
                        </span>
                        <Button
                            variant="primary"
                            icon={Send}
                            loading={busy === "submit"}
                            disabled={busy !== "" || errors.length > 0}
                            title={errors.length ? "Fix the items marked in red first" : undefined}
                            onClick={submit}
                        >
                            {busy === "submit" ? "Sending to Meta…" : "Submit for review"}
                        </Button>
                    </div>
                </div>

                <div className="min-w-0 xl:sticky xl:top-4 xl:self-start">
                    <p className="mb-2 text-[12px] font-semibold text-fg-3">Preview on WhatsApp</p>
                    <WaPreview
                        headerFormat={t.headerFormat}
                        headerText={t.headerText}
                        mediaUrl={t.media?.previewUrl}
                        mediaName={t.media?.filename}
                        body={fillVariables(t.body, t.samples)}
                        footer={t.footer}
                        buttons={orderButtons(t.buttons)}
                    />
                    <p className="mt-2 text-[11.5px] text-fg-3">Shown with your samples. Each lead sees their own values.</p>
                </div>
            </div>
        </Card>
    );
}
