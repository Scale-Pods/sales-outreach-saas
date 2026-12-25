"use client";

/**
 * The small controls of the template editor: inputs with a character counter, a searchable picker,
 * the variable menu, file upload, and the button rows.
 */
import { useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { ChevronDown, FileText, GripVertical, Info, Loader2, Plus, TriangleAlert, Upload, Video, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button, Input, Select, cx } from "@/components/saas/ui";
import { LIMITS, MEDIA_RULES, type Issue, type TemplateButton } from "@/lib/whatsapp/template-rules";
import { DIAL_CODES, joinPhone, splitPhone } from "@/lib/whatsapp/template-options";

export function IssueLines({ items }: { items: Issue[] }) {
    if (!items.length) return null;
    return (
        <div className="mt-1.5 space-y-1" role="status">
            {items.map((i, k) => (
                <p key={k} className={cx("flex items-start gap-1.5 text-[12px] leading-snug", i.level === "error" ? "text-danger" : i.level === "warning" ? "text-warning" : "text-fg-3")}>
                    {i.level === "tip" ? <Info size={12} className="mt-[2px] shrink-0" /> : <TriangleAlert size={12} className="mt-[2px] shrink-0" />}
                    <span>{i.message}</span>
                </p>
            ))}
        </div>
    );
}

/** A text input with "used/allowed" inside its right edge, never over the typed text. */
export function CountedInput({ value, max, invalid, className, style, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "value"> & { value: string; max: number; invalid?: boolean }) {
    return (
        <div className="relative min-w-0">
            <Input
                {...props}
                value={value}
                maxLength={max}
                aria-invalid={invalid || undefined}
                className={className}
                // padding and border are set here because the input's own style sheet outranks utility classes
                style={{ paddingRight: `${String(max).length * 2 + 2.5}ch`, ...(invalid ? { borderColor: "rgb(239 68 68)" } : {}), ...style }}
            />
            <span aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] tabular-nums text-fg-3">
                {value.length}/{max}
            </span>
        </div>
    );
}

export function Labelled({ label, optional, children, className }: { label: ReactNode; optional?: boolean; children: ReactNode; className?: string }) {
    return (
        <div className={cx("min-w-0", className)}>
            <p className="mb-1.5 text-[12.5px] font-semibold text-fg">
                {label}
                {optional && <span className="font-normal text-fg-3"> · Optional</span>}
            </p>
            {children}
        </div>
    );
}

/** A dropdown you can type into, for long lists (languages, country codes). */
export function SearchSelect({ value, shown, options, onChange, disabled, label, className }: { value: string; shown?: ReactNode; options: { value: string; label: string; hint?: string }[]; onChange: (v: string) => void; disabled?: boolean; label: string; className?: string }) {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState("");
    const needle = q.trim().toLowerCase();
    const list = needle ? options.filter((o) => `${o.label} ${o.hint ?? ""} ${o.value}`.toLowerCase().includes(needle)) : options;
    const pick = (v: string) => {
        onChange(v);
        setOpen(false);
        setQ("");
    };
    return (
        <Popover open={open} onOpenChange={(o) => (setOpen(o), setQ(""))}>
            <PopoverTrigger asChild>
                <button type="button" disabled={disabled} aria-label={label} className={cx("sp-input flex items-center justify-between gap-2 text-left", disabled && "cursor-not-allowed opacity-50", className)}>
                    <span className="min-w-0 truncate">{shown ?? options.find((o) => o.value === value)?.label ?? value}</span>
                    <ChevronDown size={15} className="shrink-0 opacity-60" />
                </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[260px] p-2" style={{ background: "rgb(var(--surface))" }}>
                <Input
                    autoFocus
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && list[0] && (e.preventDefault(), pick(list[0].value))}
                    placeholder="Search"
                    aria-label={`Search ${label.toLowerCase()}`}
                />
                <div role="listbox" aria-label={label} className="mt-1.5 max-h-[240px] overflow-y-auto">
                    {list.map((o) => (
                        <button
                            key={o.value}
                            type="button"
                            role="option"
                            aria-selected={o.value === value}
                            onClick={() => pick(o.value)}
                            className={cx("block w-full rounded-lg px-2.5 py-1.5 text-left text-[13px] text-fg hover:bg-tint/[0.07]", o.value === value && "bg-tint/[0.07] font-semibold")}
                        >
                            {o.label}
                            {o.hint && <span className="block text-[11px] font-normal text-fg-3">{o.hint}</span>}
                        </button>
                    ))}
                    {!list.length && <p className="px-2.5 py-2 text-[12px] text-fg-3">Nothing matches.</p>}
                </div>
            </PopoverContent>
        </Popover>
    );
}

export type Column = { key: string; label: string };

/** "Add variable": an empty one, or one already filled from a column of the lead data. */
export function VariableMenu({ columns, onPick, disabled, title, keepsFocus }: { columns: Column[]; onPick: (column: string | null) => void; disabled?: boolean; title?: string; keepsFocus?: boolean }) {
    // the menu would otherwise take the cursor back from the field the variable went into
    const picked = useRef(false);
    const pick = (column: string | null) => {
        picked.current = true;
        onPick(column);
    };
    return (
        <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" icon={Plus} disabled={disabled} title={title}>
                    Add variable
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
                align="end"
                className="max-h-[300px] w-[240px] overflow-y-auto"
                style={{ background: "rgb(var(--surface))" }}
                onCloseAutoFocus={(e) => {
                    if (keepsFocus && picked.current) e.preventDefault();
                    picked.current = false;
                }}
            >
                <DropdownMenuItem onSelect={() => pick(null)}>Variable, fill it later</DropdownMenuItem>
                {columns.length > 0 && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel className="text-[11px] font-semibold text-fg-3">Filled from your lead data</DropdownMenuLabel>
                        {columns.map((c) => (
                            <DropdownMenuItem key={c.key} onSelect={() => pick(c.key)}>
                                <span className="min-w-0 truncate">{c.label}</span>
                            </DropdownMenuItem>
                        ))}
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

const EMOJI = ["👋", "🙂", "😊", "😉", "🙏", "👍", "🤝", "🎉", "✨", "🔥", "🚀", "💡", "✅", "❗", "❓", "⭐", "📅", "⏰", "📞", "📩", "📍", "🔗", "💬", "📈", "💰", "🎁", "🛒", "🏷️", "📦", "🚚", "🔒", "👉"];

export function EmojiButton({ onPick }: { onPick: (e: string) => void }) {
    const [open, setOpen] = useState(false);
    const picked = useRef(false);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <button type="button" className="sp-btn sp-btn-ghost sp-btn-sm sp-btn-icon" title="Emoji" aria-label="Emoji">
                    <span aria-hidden>🙂</span>
                </button>
            </PopoverTrigger>
            <PopoverContent
                align="end"
                className="w-[264px] p-2"
                style={{ background: "rgb(var(--surface))" }}
                onCloseAutoFocus={(e) => {
                    // the cursor stays in the message, after the emoji
                    if (picked.current) e.preventDefault();
                    picked.current = false;
                }}
            >
                <div className="grid grid-cols-8 gap-0.5">
                    {EMOJI.map((e) => (
                        <button key={e} type="button" onClick={() => ((picked.current = true), onPick(e), setOpen(false))} className="rounded-md py-1 text-[17px] hover:bg-tint/10">
                            {e}
                        </button>
                    ))}
                </div>
            </PopoverContent>
        </Popover>
    );
}

export type MediaFormat = keyof typeof MEDIA_RULES;
export type Media = { handle: string; path: string; mime: string; filename: string; previewUrl?: string };

/** Drag a file in, or click to pick one. */
export function MediaDrop({ format, media, busy, onFile, onClear }: { format: MediaFormat; media: Media | null; busy: boolean; onFile: (f: File) => void; onClear: () => void }) {
    const [over, setOver] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const rule = MEDIA_RULES[format];
    if (media) {
        return (
            <div className="glass-inset flex items-center gap-3 rounded-xl p-2.5">
                {media.previewUrl && format === "IMAGE" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={media.previewUrl} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-md object-cover" />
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
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !busy && (e.preventDefault(), input.current?.click())}
            onDragOver={(e) => (e.preventDefault(), setOver(true))}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f && !busy) onFile(f);
            }}
            className={cx("flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center", over ? "border-brand bg-brand/5" : "hover:bg-tint/[0.03]", busy && "pointer-events-none opacity-70")}
            style={over ? undefined : { borderColor: "var(--line-strong)" }}
        >
            {busy ? <Loader2 size={20} className="animate-spin text-fg-3" /> : <Upload size={20} className="text-fg-3" />}
            <p className="text-[13px] font-medium text-fg">{busy ? "Uploading to Meta…" : `Drag ${format === "IMAGE" ? "an" : "a"} ${format.toLowerCase()} here, or click to choose`}</p>
            <p className="text-[11.5px] text-fg-3">{rule.label}</p>
            <input
                ref={input}
                type="file"
                accept={rule.accept}
                className="hidden"
                onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) onFile(f);
                }}
            />
        </div>
    );
}

/* ───────────── button rows ───────────── */

/** A button as the editor holds it: `column` is the lead data filling its variable, `country` the dial code shown. */
export type EditorButton = TemplateButton & { column?: string; country?: string; /** count who clicks this website button */ count?: boolean };

export const ACTION_LABELS: Record<Exclude<TemplateButton["type"], "QUICK_REPLY">, string> = {
    URL: "Visit website",
    PHONE_NUMBER: "Call phone number",
    VOICE_CALL: "Call on WhatsApp",
    COPY_CODE: "Copy offer code",
    FLOW: "Complete form",
};

function Cell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
    return (
        <div className={cx("min-w-0", className)}>
            <p className="mb-1 text-[11.5px] font-semibold text-fg-3">{label}</p>
            {children}
        </div>
    );
}

export function ButtonRow({
    button: b,
    columns,
    actions,
    maxCode,
    onChange,
    onRemove,
    onMove,
    drag,
}: {
    button: EditorButton;
    columns: Column[];
    /** the action types this row can change to */
    actions: { value: TemplateButton["type"]; label: string }[];
    maxCode: number;
    onChange: (b: EditorButton) => void;
    onRemove: () => void;
    onMove: (by: -1 | 1) => void;
    drag: { dragging: boolean; onStart: () => void; onOver: () => void; onEnd: () => void };
}) {
    const [armed, setArmed] = useState(false);
    const dynamic = b.type === "URL" && b.url.includes("{{");
    const phone = b.type === "PHONE_NUMBER" ? splitPhone(b.phone_number, b.country) : null;
    const columnOptions = [{ value: "", label: "Choose when sending" }, ...columns.map((c) => ({ value: c.key, label: c.label }))];
    return (
        <div
            draggable={armed}
            onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", "button");
                drag.onStart();
            }}
            onDragOver={(e) => (e.preventDefault(), drag.onOver())}
            onDragEnd={() => (setArmed(false), drag.onEnd())}
            onDrop={(e) => e.preventDefault()}
            className={cx("glass-inset flex items-start gap-2 rounded-xl p-2.5", drag.dragging && "opacity-50")}
        >
            <button
                type="button"
                className="mt-[22px] flex h-9 w-6 shrink-0 cursor-grab items-center justify-center rounded text-fg-3 hover:text-fg"
                onPointerDown={() => setArmed(true)}
                onPointerUp={() => setArmed(false)}
                onKeyDown={(e) => {
                    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                        e.preventDefault();
                        onMove(e.key === "ArrowUp" ? -1 : 1);
                    }
                }}
                title="Drag to reorder, or use the up and down keys"
                aria-label="Reorder button"
            >
                <GripVertical size={15} />
            </button>
            <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2">
                <Cell label={b.type === "QUICK_REPLY" ? "Type" : "Type of action"} className="w-full sm:w-[170px]">
                    {b.type === "QUICK_REPLY" ? (
                        <p className="sp-input flex items-center truncate text-fg-2">{b.text === "Stop promotions" ? "Marketing opt-out" : "Custom"}</p>
                    ) : (
                        <Select value={b.type} onChange={(e) => onChange(blankButton(e.target.value as TemplateButton["type"]))} options={actions} aria-label="Type of action" />
                    )}
                </Cell>
                <Cell label="Button text" className="w-full sm:min-w-[190px] sm:flex-1">
                    {b.type === "COPY_CODE" ? (
                        <p className="sp-input flex items-center text-fg-2">{b.text}</p>
                    ) : (
                        <CountedInput value={b.text} max={LIMITS.buttonText} placeholder="Button text" aria-label="Button text" onChange={(e) => onChange({ ...b, text: e.target.value })} />
                    )}
                </Cell>

                {b.type === "URL" && (
                    <>
                        <Cell label="URL type" className="w-full sm:w-[120px]">
                            <Select
                                value={dynamic ? "dynamic" : "static"}
                                aria-label="URL type"
                                onChange={(e) => onChange({ ...b, url: e.target.value === "dynamic" ? `${b.url.replace(/\{\{[^{}]*\}\}/g, "")}{{1}}` : b.url.replace(/\{\{[^{}]*\}\}/g, ""), sample: undefined, column: undefined, count: false })}
                                options={[
                                    { value: "static", label: "Static" },
                                    { value: "dynamic", label: "Dynamic" },
                                ]}
                            />
                        </Cell>
                        <Cell label="Website URL" className="w-full sm:min-w-[260px] sm:flex-[2]">
                            <div className="flex items-center gap-1.5">
                                <div className="min-w-0 flex-1">
                                    <CountedInput
                                        value={dynamic ? b.url.replace(/\{\{1\}\}$/, "") : b.url}
                                        max={LIMITS.url}
                                        placeholder="https://www.example.com"
                                        aria-label="Website URL"
                                        onChange={(e) => onChange({ ...b, url: `${e.target.value.trim()}${dynamic ? "{{1}}" : ""}` })}
                                    />
                                </div>
                                {dynamic && <span className="shrink-0 font-mono text-[12px] text-fg-3">{"{{1}}"}</span>}
                            </div>
                        </Cell>
                        {!dynamic && (
                            <label className="flex w-full items-start gap-2 text-[12px] text-fg-2">
                                <input type="checkbox" className="mt-[3px]" checked={Boolean(b.count)} onChange={(e) => onChange({ ...b, count: e.target.checked })} />
                                <span>
                                    Count who clicks
                                    <span className="block text-fg-3">You see who opened it and can follow up with them. The button goes through this app for a moment, then to your page.</span>
                                </span>
                            </label>
                        )}
                        {dynamic && (
                            <>
                                <Cell label="Sample link (the whole address)" className="w-full sm:min-w-[260px] sm:flex-[2]">
                                    <Input value={b.sample ?? ""} maxLength={LIMITS.url} placeholder="https://www.example.com/abc123" aria-label="Sample link" onChange={(e) => onChange({ ...b, sample: e.target.value.trim() })} />
                                </Cell>
                                <Cell label="Ending filled from" className="w-full sm:w-[200px]">
                                    <Select value={b.column ?? ""} options={columnOptions} aria-label="Link ending filled from" onChange={(e) => onChange({ ...b, column: e.target.value || undefined })} />
                                </Cell>
                            </>
                        )}
                    </>
                )}

                {b.type === "PHONE_NUMBER" && phone && (
                    <>
                        <Cell label="Country" className="w-full sm:w-[120px]">
                            <SearchSelect
                                label="Country code"
                                value={phone.iso}
                                shown={`${phone.iso} +${DIAL_CODES.find(([c]) => c === phone.iso)?.[1]}`}
                                options={DIAL_CODES.map(([iso, dial, name]) => ({ value: iso, label: `${iso} +${dial}`, hint: name }))}
                                onChange={(iso) => onChange({ ...b, country: iso, phone_number: joinPhone(iso, phone.local) })}
                            />
                        </Cell>
                        <Cell label="Phone number" className="w-full sm:min-w-[200px] sm:flex-1">
                            <CountedInput value={phone.local} max={20} inputMode="tel" placeholder="9876543210" aria-label="Phone number" onChange={(e) => onChange({ ...b, country: phone.iso, phone_number: joinPhone(phone.iso, e.target.value) })} />
                        </Cell>
                    </>
                )}

                {b.type === "VOICE_CALL" && (
                    <>
                        <Cell label="Active for" className="w-full sm:w-[150px]">
                            <Select
                                value={String(b.activeDays ?? 7)}
                                aria-label="Active for"
                                onChange={(e) => onChange({ ...b, activeDays: Number(e.target.value) })}
                                options={Array.from({ length: LIMITS.callDays }, (_, i) => ({ value: String(i + 1), label: `${i + 1} day${i ? "s" : ""}` }))}
                            />
                        </Cell>
                        <p className="flex w-full items-start gap-1.5 text-[11.5px] text-fg-3">
                            <Info size={12} className="mt-[2px] shrink-0" /> Turn on calling for your number in WhatsApp Manager first, or Meta will refuse this button.
                        </p>
                    </>
                )}

                {b.type === "COPY_CODE" && (
                    <>
                        <Cell label="Example code" className="w-full sm:min-w-[180px] sm:flex-1">
                            <CountedInput value={b.example} max={maxCode} placeholder="SAVE20" aria-label="Example code" onChange={(e) => onChange({ ...b, example: e.target.value })} />
                        </Cell>
                        <Cell label="Code filled from" className="w-full sm:w-[200px]">
                            <Select value={b.column ?? ""} options={columnOptions} aria-label="Code filled from" onChange={(e) => onChange({ ...b, column: e.target.value || undefined })} />
                        </Cell>
                    </>
                )}

                {b.type === "FLOW" && (
                    <Cell label="Flow ID (from WhatsApp Manager)" className="w-full sm:min-w-[220px] sm:flex-1">
                        <Input value={b.flow_id} maxLength={40} inputMode="numeric" placeholder="1234567890" aria-label="Flow ID" onChange={(e) => onChange({ ...b, flow_id: e.target.value })} />
                    </Cell>
                )}
            </div>
            <Button size="sm" variant="ghost" icon={X} className="mt-[24px] shrink-0" onClick={onRemove} aria-label="Remove button" />
        </div>
    );
}

export function blankButton(type: TemplateButton["type"]): EditorButton {
    if (type === "URL") return { type, text: "Visit website", url: "" };
    if (type === "PHONE_NUMBER") return { type, text: "Call phone number", phone_number: "" };
    if (type === "VOICE_CALL") return { type, text: "Call on WhatsApp", activeDays: 7 };
    if (type === "COPY_CODE") return { type, text: "Copy offer code", example: "" };
    if (type === "FLOW") return { type, text: "Fill the form", flow_id: "" };
    return { type, text: "" };
}
