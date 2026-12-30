"use client";

import Link from "next/link";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import type { ButtonHTMLAttributes, ComponentType, CSSProperties, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronDown, Copy, Eye, EyeOff, Info, Loader2, Minus, Plus, X } from "lucide-react";
import * as RSelect from "@radix-ui/react-select";
import * as RCheckbox from "@radix-ui/react-checkbox";
import { InfoDot } from "@/components/whatsapp/hint";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type IconType = ComponentType<any>;

/* ───────────────────────── Layout ───────────────────────── */

/** For working screens (tables, editors, boards) that should use the whole window. */
export const WIDE = "max-w-[1800px]";

export function Page({ children, width = "max-w-6xl" }: { children: ReactNode; width?: string }) {
    return <div className={cx("mx-auto w-full space-y-6 pb-12 sp-rise", width)}>{children}</div>;
}

export function PageHeader({
    title,
    description,
    actions,
}: {
    /** kept so callers can describe the page; the header itself stays plain */
    icon?: IconType;
    accent?: string;
    eyebrow?: string;
    title: string;
    description?: ReactNode;
    actions?: ReactNode;
}) {
    return (
        <div className="flex flex-col gap-3 border-b border-tint/[0.08] pb-5 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0">
                <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-fg">{title}</h1>
                {description && <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-fg-3">{description}</p>}
            </div>
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
    );
}

export function Card({
    title,
    description,
    icon: Icon,
    actions,
    children,
    className,
    bodyClassName,
    footer,
    panel,
    info,
}: {
    /** what the card shows or does, on hover over the "i" by its title */
    info?: string;
    title?: ReactNode;
    description?: ReactNode;
    icon?: IconType;
    accent?: string;
    actions?: ReactNode;
    children?: ReactNode;
    className?: string;
    bodyClassName?: string;
    footer?: ReactNode;
    /** a grey panel with a title strip and no border; never put one inside another */
    panel?: boolean;
}) {
    const hasHeader = title || actions;
    return (
        <section className={cx("flex min-w-0 flex-col", panel ? "sp-panel" : "glass rounded-lg", className)}>
            {hasHeader && (
                <header className={cx("flex flex-wrap items-start justify-between gap-x-4 gap-y-3", panel ? "sp-panel-head" : "px-4 pb-4 pt-5 sm:px-5")}>
                    <div className="flex min-w-0 flex-[1_1_220px] items-start gap-3">
                        {Icon && <Icon size={16} className="mt-0.5 shrink-0 text-fg-3" />}
                        <div className="min-w-0 pt-0.5">
                            {title && (
                                <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-fg">
                                    {title}
                                    {info && <InfoDot label={typeof title === "string" ? title : "this card"}>{info}</InfoDot>}
                                </h2>
                            )}
                            {description && <p className="mt-0.5 text-[12.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>{description}</p>}
                        </div>
                    </div>
                    {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
                </header>
            )}
            {children !== undefined && (
                <div className={cx(panel ? "sp-panel-body" : hasHeader ? "px-4 pb-5 sm:px-5" : "p-4 sm:p-5", "min-w-0 flex-1", bodyClassName)}>{children}</div>
            )}
            {footer && (
                <footer className={cx("flex flex-wrap items-center justify-end gap-2 border-t py-3.5", panel ? "px-4 sm:px-5" : "px-5")} style={{ borderColor: "var(--line)" }}>
                    {footer}
                </footer>
            )}
        </section>
    );
}

export function Divider({ className }: { className?: string }) {
    return <div className={cx("h-px w-full", className)} style={{ background: "var(--line)" }} />;
}

/* ───────────────────────── Buttons ───────────────────────── */

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "success";
type BtnSize = "sm" | "md" | "lg";

export function Button({
    variant = "secondary",
    size = "md",
    icon: Icon,
    iconRight: IconRight,
    loading,
    href,
    className,
    children,
    ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: BtnVariant;
    size?: BtnSize;
    icon?: IconType;
    iconRight?: IconType;
    loading?: boolean;
    href?: string;
}) {
    const cls = cx("sp-btn", `sp-btn-${variant}`, size !== "md" && `sp-btn-${size}`, !children && "sp-btn-icon", className);
    const inner = (
        <>
            {loading ? <Loader2 className="animate-spin" /> : Icon ? <Icon /> : null}
            {children}
            {IconRight && !loading && <IconRight />}
        </>
    );
    if (href) {
        return (
            <Link href={href} className={cls}>
                {inner}
            </Link>
        );
    }
    return (
        <button type="button" className={cls} disabled={loading || rest.disabled} {...rest}>
            {inner}
        </button>
    );
}

/* ───────────────────────── Forms ───────────────────────── */

export function Field({
    label,
    hint,
    required,
    children,
    className,
    aside,
}: {
    label?: ReactNode;
    hint?: ReactNode;
    required?: boolean;
    children: ReactNode;
    className?: string;
    aside?: ReactNode;
}) {
    return (
        <div className={cx("min-w-0", className)}>
            {(label || aside) && (
                <div className="flex items-center justify-between gap-2">
                    {label && (
                        <label className="sp-label">
                            {label}
                            {required && <span style={{ color: "#EF4444" }}> *</span>}
                        </label>
                    )}
                    {aside && <div className="mb-1.5 text-[11px]" style={{ color: "var(--text-3)" }}>{aside}</div>}
                </div>
            )}
            {children}
            {hint && <p className="sp-hint">{hint}</p>}
        </div>
    );
}

export function Input({ className, mono, ...props }: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
    return <input className={cx("sp-input", mono && "mono", className)} {...props} />;
}

/** Whole-number field with − and + buttons. Typing works too; the value stays between min and max. */
export function NumberInput({ value, onChange, min = 0, max = Number.MAX_SAFE_INTEGER, step = 1, className, disabled, "aria-label": ariaLabel }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; className?: string; disabled?: boolean; "aria-label"?: string }) {
    const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));
    const btn = "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-2 transition-colors hover:bg-tint/10 hover:text-fg disabled:pointer-events-none disabled:opacity-30";
    return (
        <div className={cx("sp-input flex items-center gap-1 !px-1 focus-within:!border-indigo-500/75", disabled && "opacity-50", className)}>
            <button type="button" className={btn} aria-label="Decrease" disabled={disabled || value <= min} onClick={() => onChange(clamp(value - step))}>
                <Minus size={14} />
            </button>
            <input
                inputMode="numeric"
                aria-label={ariaLabel}
                disabled={disabled}
                value={Number.isFinite(value) ? String(value) : ""}
                onChange={(e) => {
                    const d = e.target.value.replace(/\D/g, "");
                    onChange(d === "" ? min : clamp(Number(d)));
                }}
                onKeyDown={(e) => {
                    if (e.key === "ArrowUp") (e.preventDefault(), onChange(clamp(value + step)));
                    if (e.key === "ArrowDown") (e.preventDefault(), onChange(clamp(value - step)));
                }}
                className="h-full w-full min-w-0 bg-transparent text-center text-[13.5px] tabular-nums text-fg outline-none"
            />
            <button type="button" className={btn} aria-label="Increase" disabled={disabled || value >= max} onClick={() => onChange(clamp(value + step))}>
                <Plus size={14} />
            </button>
        </div>
    );
}

export function Textarea({ className, mono, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }) {
    return <textarea className={cx("sp-input", mono && "mono", className)} {...props} />;
}

type Opt = string | { value: string; label: string; hint?: string };
const EMPTY = "__sp_empty__"; // Radix items can't use "" as a value

/**
 * Dropdown (Radix Select): keyboard + screen-reader friendly, styled popover, check mark on the
 * chosen item. Same props as before — onChange receives { target: { value } } — so every caller works.
 */
export function Select({
    options,
    className,
    value,
    defaultValue,
    onChange,
    disabled,
    placeholder,
    ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange"> & {
    options: Opt[];
    placeholder?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onChange?: (e: any) => void;
}) {
    const norm = (v: unknown) => (v === undefined || v === null ? undefined : String(v) === "" ? EMPTY : String(v));
    const list = options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
    return (
        <RSelect.Root
            value={norm(value)}
            defaultValue={norm(defaultValue)}
            disabled={disabled}
            onValueChange={(v) => {
                const real = v === EMPTY ? "" : v;
                onChange?.({ target: { value: real }, currentTarget: { value: real } });
            }}
        >
            <RSelect.Trigger className={cx("sp-input flex items-center justify-between gap-2 text-left data-[placeholder]:text-fg-3", disabled && "cursor-not-allowed opacity-50", className)} aria-label={rest["aria-label"] as string | undefined} id={rest.id}>
                <span className="min-w-0 flex-1 truncate">
                    <RSelect.Value placeholder={placeholder ?? "Select…"} />
                </span>
                <RSelect.Icon>
                    <ChevronDown size={15} className="shrink-0 opacity-60" />
                </RSelect.Icon>
            </RSelect.Trigger>
            <RSelect.Portal>
                <RSelect.Content
                    position="popper"
                    sideOffset={6}
                    className="z-[1000] max-h-[min(360px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border p-1 shadow-2xl"
                    style={{ background: "rgb(var(--surface))", borderColor: "var(--line-strong)" }}
                >
                    <RSelect.Viewport className="p-0.5">
                        {list.map((o) => (
                            <RSelect.Item
                                key={o.value}
                                value={o.value === "" ? EMPTY : o.value}
                                className="relative flex cursor-pointer select-none items-center gap-2 rounded-lg py-2 pl-8 pr-3 text-[13px] text-fg outline-none data-[highlighted]:bg-tint/[0.07] data-[state=checked]:font-semibold data-[state=checked]:text-fg"
                            >
                                <RSelect.ItemIndicator className="absolute left-2.5 flex items-center">
                                    <Check size={14} style={{ color: "#8B5CF6" }} />
                                </RSelect.ItemIndicator>
                                <span className="min-w-0 flex-1">
                                    <RSelect.ItemText>{o.label}</RSelect.ItemText>
                                    {o.hint && <span className="block text-[11px] font-normal text-fg-3">{o.hint}</span>}
                                </span>
                            </RSelect.Item>
                        ))}
                    </RSelect.Viewport>
                </RSelect.Content>
            </RSelect.Portal>
        </RSelect.Root>
    );
}

/** Checkbox (Radix) with an optional label and description. */
export function Checkbox({ checked, onChange, label, description, disabled, className }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; description?: ReactNode; disabled?: boolean; className?: string }) {
    return (
        <label className={cx("flex cursor-pointer items-start gap-2.5", disabled && "cursor-not-allowed opacity-50", className)}>
            <RCheckbox.Root
                checked={checked}
                disabled={disabled}
                onCheckedChange={(v) => onChange(v === true)}
                className="mt-[1px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors data-[state=checked]:border-transparent"
                style={{ borderColor: "var(--line-strong)", background: checked ? "#1D5BD6" : "rgb(var(--surface))" }}
            >
                <RCheckbox.Indicator>
                    <Check size={13} strokeWidth={3} className="text-fg" />
                </RCheckbox.Indicator>
            </RCheckbox.Root>
            {(label || description) && (
                <span className="min-w-0 leading-tight">
                    {label && <span className="block text-[13px] text-fg">{label}</span>}
                    {description && <span className="mt-0.5 block text-[11.5px]" style={{ color: "var(--text-3)" }}>{description}</span>}
                </span>
            )}
        </label>
    );
}

const pad = (n: number) => String(n).padStart(2, "0");
/** "HH:MM" picker (every 15 minutes), shown as 9:00 AM style. */
export function TimeSelect({ value, onChange, step = 15, className, disabled }: { value: string; onChange: (v: string) => void; step?: number; className?: string; disabled?: boolean }) {
    const opts: { value: string; label: string }[] = [];
    for (let m = 0; m < 24 * 60; m += step) {
        const h = Math.floor(m / 60);
        const mm = m % 60;
        opts.push({ value: `${pad(h)}:${pad(mm)}`, label: `${((h + 11) % 12) + 1}:${pad(mm)} ${h < 12 ? "AM" : "PM"}` });
    }
    if (value && !opts.some((o) => o.value === value)) {
        const [h, mm] = value.split(":").map(Number);
        opts.push({ value, label: `${((h + 11) % 12) + 1}:${pad(mm)} ${h < 12 ? "AM" : "PM"}` });
        opts.sort((a, b) => a.value.localeCompare(b.value));
    }
    return (
        <div className={cx("relative", className)}>
            <Select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} options={opts} />
        </div>
    );
}

/** Number with − / + buttons, clamped to [min, max]. */
export function NumberStepper({ value, onChange, min = 0, max = 1_000_000, step = 1, suffix, className, disabled, "aria-label": ariaLabel }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string; className?: string; disabled?: boolean; "aria-label"?: string }) {
    const clamp = (v: number) => Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));
    const [text, setText] = useState(String(value));
    useEffect(() => setText(String(value)), [value]);
    const btn = "flex h-full w-9 shrink-0 items-center justify-center text-fg-2 transition-colors hover:bg-tint/[0.07] hover:text-fg disabled:opacity-30";
    return (
        <div className={cx("sp-input flex h-10 items-stretch overflow-hidden p-0", disabled && "opacity-50", className)}>
            <button type="button" className={btn} disabled={disabled || value <= min} onClick={() => onChange(clamp(value - step))} aria-label="Decrease">
                <Minus size={14} />
            </button>
            <input
                className="min-w-0 flex-1 bg-transparent text-center text-[13px] tabular-nums text-fg outline-none"
                inputMode="numeric"
                aria-label={ariaLabel}
                value={text}
                disabled={disabled}
                onChange={(e) => setText(e.target.value.replace(/[^\d-]/g, ""))}
                onBlur={() => {
                    const v = clamp(parseInt(text, 10));
                    setText(String(v));
                    if (v !== value) onChange(v);
                }}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
            {suffix && <span className="flex items-center pr-1 text-[12px] text-fg-3">{suffix}</span>}
            <button type="button" className={btn} disabled={disabled || value >= max} onClick={() => onChange(clamp(value + step))} aria-label="Increase">
                <Plus size={14} />
            </button>
        </div>
    );
}

export function SecretInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
    const [show, setShow] = useState(false);
    return (
        <div className="relative">
            <input
                className="sp-input mono"
                style={{ paddingRight: 40 }}
                type={show ? "text" : "password"}
                value={value}
                placeholder={placeholder}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => onChange(e.target.value)}
            />
            <button
                type="button"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? "Hide value" : "Show value"}
                className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md transition-colors hover:bg-tint/10"
                style={{ color: "var(--text-3)" }}
            >
                {show ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
        </div>
    );
}

export function CopyField({ value, label }: { value: string; label?: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <div className="min-w-0">
            {label && <span className="sp-label">{label}</span>}
            <div className="glass-inset flex h-10 items-center gap-2 rounded-[10px] pl-3 pr-1.5">
                <span className="min-w-0 flex-1 truncate font-mono text-[12px]" style={{ color: "var(--text-2)" }} title={value}>
                    {value}
                </span>
                <button
                    type="button"
                    onClick={() => {
                        navigator.clipboard?.writeText(value);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1400);
                    }}
                    aria-label="Copy"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-tint/10"
                    style={{ color: copied ? "#10B981" : "var(--text-3)" }}
                >
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                </button>
            </div>
        </div>
    );
}

export function Toggle({ checked, onChange, label, size = "md", disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label?: string; size?: "sm" | "md"; disabled?: boolean }) {
    const w = size === "sm" ? 32 : 38;
    const h = size === "sm" ? 18 : 22;
    const k = h - 4;
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            disabled={disabled}
            onClick={() => {
                if (!disabled) onChange(!checked);
            }}
            className="relative shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            style={{
                width: w,
                height: h,
                background: checked ? "#1D5BD6" : "rgb(var(--tint) / 0.18)",
                border: "1px solid transparent",
            }}
        >
            <span
                className="absolute top-1/2 rounded-full bg-white transition-transform"
                style={{ width: k, height: k, left: 1, transform: `translate(${checked ? w - k - 4 : 1}px, -50%)`, boxShadow: "0 1px 3px rgba(0,0,0,0.4)" }}
            />
        </button>
    );
}

export function ToggleRow({ title, description, checked, onChange }: { title: string; description?: string; checked: boolean; onChange: (v: boolean) => void }) {
    return (
        <div className="flex items-center justify-between gap-4 py-3">
            <div className="min-w-0">
                <p className="text-[13px] font-medium text-fg">{title}</p>
                {description && <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>{description}</p>}
            </div>
            <Toggle checked={checked} onChange={onChange} label={title} />
        </div>
    );
}

/** A number setting on one line: what it is on the left, a compact − / + on the right. */
export function StepperRow({ title, description, value, onChange, min, max, disabled }: { title: string; description?: string; value: number; onChange: (v: number) => void; min?: number; max?: number; disabled?: boolean }) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-56">
                <p className="text-[13px] font-medium text-fg">{title}</p>
                {description && <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>{description}</p>}
            </div>
            <NumberStepper value={value} min={min} max={max} disabled={disabled} onChange={onChange} className="w-32 shrink-0" aria-label={title} />
        </div>
    );
}

export function Slider({
    value,
    min,
    max,
    step = 1,
    onChange,
    format,
}: {
    value: number;
    min: number;
    max: number;
    step?: number;
    onChange: (v: number) => void;
    format?: (v: number) => string;
}) {
    const pct = ((value - min) / (max - min)) * 100;
    return (
        <div className="flex items-center gap-3">
            <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={(e) => onChange(Number(e.target.value))}
                className="h-1.5 flex-1"
                style={{ background: `linear-gradient(90deg, rgb(var(--brand)) ${pct}%, rgb(var(--tint) / 0.12) ${pct}%)`, borderRadius: 999 }}
            />
            <span className="glass-inset w-14 shrink-0 rounded-md py-1 text-center font-mono text-[11.5px]" style={{ color: "var(--text-2)" }}>
                {format ? format(value) : value}
            </span>
        </div>
    );
}

/* ───────────────────────── Status ───────────────────────── */

type Tone = "blue" | "green" | "amber" | "red" | "violet" | "slate" | "teal";
const tone = (v: string) => ({ fg: `rgb(var(--${v}))`, bg: `rgb(var(--${v}) / 0.09)`, bd: `rgb(var(--${v}) / 0.22)` });
const TONES: Record<Tone, { fg: string; bg: string; bd: string }> = {
    blue: tone("brand"),
    green: tone("success"),
    amber: tone("warning"),
    red: tone("danger"),
    violet: tone("violet"),
    teal: tone("success"),
    slate: { fg: "rgb(var(--fg-2))", bg: "rgb(var(--tint) / 0.05)", bd: "rgb(var(--tint) / 0.12)" },
};

/** A short state label. With a dot it's plain text and the dot carries the colour; without one, a soft grey chip. */
export function Badge({ tone = "slate", children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
    const t = TONES[tone];
    return (
        <span
            className={cx("inline-flex h-[20px] shrink-0 items-center gap-1.5 whitespace-nowrap text-[12px] font-medium", dot ? "text-fg-2" : "rounded bg-tint/[0.06] px-1.5", className)}
            style={dot ? undefined : { color: t.fg }}
        >
            {dot && <span className="h-1.5 w-1.5 rounded-full" style={{ background: t.fg }} />}
            {children}
        </span>
    );
}

export type ConnStatus = "connected" | "pending" | "disconnected" | "error";
export function StatusBadge({ status }: { status: ConnStatus }) {
    const map: Record<ConnStatus, { tone: Tone; label: string }> = {
        connected: { tone: "green", label: "Connected" },
        pending: { tone: "amber", label: "Pending" },
        disconnected: { tone: "slate", label: "Not connected" },
        error: { tone: "red", label: "Error" },
    };
    const m = map[status];
    return (
        <Badge tone={m.tone} dot>
            {m.label}
        </Badge>
    );
}

/* ───────────────────────── Tabs ───────────────────────── */

export function Tabs<T extends string>({
    tabs,
    value,
    onChange,
    className,
    variant = "pill",
}: {
    tabs: { value: T; label: string; icon?: IconType; badge?: ReactNode }[];
    value: T;
    onChange: (v: T) => void;
    className?: string;
    /** "line": a hairline with a bar under the chosen tab, for page and section navigation */
    variant?: "pill" | "line";
}) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = ref.current?.querySelector<HTMLElement>('[data-active="true"]');
        const box = ref.current;
        if (el && box && box.scrollWidth > box.clientWidth) box.scrollTo({ left: el.offsetLeft - 8, behavior: "smooth" });
    }, [value]);
    return (
        <div ref={ref} className={cx(variant === "line" ? "sp-tabs-line" : "sp-tabs", className)} role="tablist">
            {tabs.map((t) => {
                const Icon = t.icon;
                return (
                    <button key={t.value} type="button" role="tab" aria-selected={value === t.value} data-active={value === t.value} className="sp-tab" onClick={() => onChange(t.value)}>
                        {Icon && <Icon />}
                        {t.label}
                        {t.badge}
                    </button>
                );
            })}
        </div>
    );
}

/* ───────────────────────── Stepper ───────────────────────── */

export function Stepper({ steps, current, onStep }: { steps: string[]; current: number; onStep?: (i: number) => void }) {
    return (
        <ol className="flex w-full items-center gap-2 overflow-x-auto sp-scroll pb-1">
            {steps.map((s, i) => {
                const done = i < current;
                const active = i === current;
                return (
                    <li key={s} className="flex min-w-0 flex-1 items-center gap-2">
                        <button
                            type="button"
                            disabled={!onStep}
                            onClick={() => onStep?.(i)}
                            className="flex min-w-0 items-center gap-2.5"
                            style={{ cursor: onStep ? "pointer" : "default" }}
                        >
                            <span
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold"
                                style={{
                                    color: done || active ? "#fff" : "var(--text-3)",
                                    background: done ? "#04785A" : active ? "#1D5BD6" : "rgb(var(--tint) / 0.05)",
                                    border: `1px solid ${done || active ? "rgb(var(--tint) / 0.18)" : "rgb(var(--tint) / 0.1)"}`,
                                }}
                            >
                                {done ? <Check size={13} /> : i + 1}
                            </span>
                            <span className="truncate text-[12.5px] font-semibold" style={{ color: active ? "rgb(var(--fg))" : done ? "var(--text-2)" : "var(--text-3)" }}>
                                {s}
                            </span>
                        </button>
                        {i < steps.length - 1 && <span className="h-px min-w-[16px] flex-1" style={{ background: done ? "rgb(var(--success) / 0.5)" : "var(--line)" }} />}
                    </li>
                );
            })}
        </ol>
    );
}

/* ───────────────────────── Misc ───────────────────────── */

export function ProviderTile({ icon: Icon, color, size = 40, text }: { icon?: IconType; color: string; size?: number; text?: string }) {
    return (
        <span
            className="flex shrink-0 items-center justify-center rounded-xl font-bold"
            style={{
                width: size,
                height: size,
                color,
                background: `${color}14`,
                border: `1px solid ${color}33`,
                fontSize: size * 0.36,
            }}
        >
            {Icon ? <Icon size={Math.round(size * 0.46)} /> : text}
        </span>
    );
}

export function EmptyState({ icon: Icon, title, description, action, flat }: { icon: IconType; title: string; description?: string; action?: ReactNode; flat?: boolean }) {
    return (
        <div className={cx("flex flex-col items-center justify-center text-center", flat ? "px-2 py-10" : "glass-inset rounded-2xl px-6 py-12")} style={flat ? undefined : { borderStyle: "dashed" }}>
            {flat ? (
                <Icon size={22} className="text-fg-3" />
            ) : (
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl" style={{ background: "rgb(var(--tint) / 0.05)", color: "rgb(var(--fg-3))", border: "1px solid var(--line)" }}>
                    <Icon size={20} />
                </span>
            )}
            <p className={cx("text-[14px] font-semibold text-fg", flat ? "mt-3" : "mt-4")}>{title}</p>
            {description && <p className="mt-1 max-w-sm text-[12.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>{description}</p>}
            {action && <div className="mt-5">{action}</div>}
        </div>
    );
}

export function Callout({ tone = "blue", title, children, icon }: { tone?: Tone; title?: string; children: ReactNode; icon?: IconType }) {
    const t = TONES[tone];
    const Icon = icon ?? (tone === "amber" || tone === "red" ? AlertTriangle : Info);
    return (
        <div className="flex items-start gap-2.5 rounded-lg border bg-surface px-3.5 py-3" style={{ borderColor: "var(--line)" }}>
            <Icon size={15} className="mt-0.5 shrink-0" style={{ color: t.fg }} />
            <div className="min-w-0 text-[12.5px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                {title && <p className="mb-0.5 font-semibold text-fg">{title}</p>}
                {children}
            </div>
        </div>
    );
}

/** A row of figures in one panel (or bare, inside a card), instead of a box per figure. */
export function StatRow({ items, bare, className }: { items: { label: string; value: ReactNode; hint?: ReactNode; title?: string; onClick?: () => void }[]; bare?: boolean; className?: string }) {
    return (
        <div className={cx("flex flex-wrap gap-y-1", !bare && "glass rounded-lg px-1 py-1", className)}>
            {items.map((it) => {
                const body = (
                    <>
                        <span className="block text-[12px] text-fg-3">{it.label}</span>
                        <span className="block text-[18px] font-semibold tabular-nums leading-snug text-fg">{it.value}</span>
                        {it.hint && <span className="block text-[11.5px] text-fg-3">{it.hint}</span>}
                    </>
                );
                const cls = cx("min-w-[96px] flex-1 text-left", bare ? "py-1 pr-4" : "px-4 py-3");
                return it.onClick ? (
                    <button key={it.label} type="button" className={cx(cls, "rounded hover:bg-tint/[0.04]")} title={it.title} onClick={it.onClick}>
                        {body}
                    </button>
                ) : (
                    <div key={it.label} className={cls} title={it.title}>
                        {body}
                    </div>
                );
            })}
        </div>
    );
}

export function StatCard({ label, value, hint, info, icon: Icon }: { label: string; value: ReactNode; hint?: ReactNode; /** what the figure means, on hover */ info?: string; icon?: IconType; accent?: string }) {
    return (
        <div className="glass relative overflow-hidden rounded-2xl p-4">
            <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 text-[12px] font-medium" style={{ color: "var(--text-3)" }}>
                    {label}
                    {info && <InfoDot label={label}>{info}</InfoDot>}
                </span>
                {Icon && <Icon size={15} className="text-fg-4" />}
            </div>
            <div className="mt-2 text-[24px] font-semibold tabular-nums tracking-[-0.03em] text-fg">{value}</div>
            {hint && <div className="mt-1 text-[11.5px]" style={{ color: "var(--text-3)" }}>{hint}</div>}
        </div>
    );
}

/** Selectable card used for radio-style choices (providers, templates, plans). */
export function ChoiceCard({
    selected,
    onClick,
    children,
    className,
    accent = "#6366F1",
}: {
    selected?: boolean;
    onClick?: () => void;
    children: ReactNode;
    className?: string;
    accent?: string;
}) {
    return (
        <div
            role="button"
            tabIndex={0}
            aria-pressed={selected}
            onClick={onClick}
            onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onClick?.();
                }
            }}
            className={cx("glass glass-hover relative flex w-full cursor-pointer flex-col items-start justify-start rounded-2xl p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tint/30", className)}
            style={selected ? { borderColor: `${accent}99`, boxShadow: `0 0 0 3px ${accent}26` } : undefined}
        >
            {selected && (
                <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full text-white" style={{ background: accent }}>
                    <Check size={12} />
                </span>
            )}
            {children}
        </div>
    );
}

/* ───────────────────────── Modal ───────────────────────── */

export function Modal({
    open,
    onClose,
    title,
    description,
    children,
    footer,
    width = 560,
}: {
    open: boolean;
    onClose: () => void;
    title: ReactNode;
    description?: ReactNode;
    children: ReactNode;
    footer?: ReactNode;
    width?: number;
}) {
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open, onClose]);
    if (!mounted || !open) return null;
    return createPortal(
        <div data-guide-allow className="fixed inset-0 z-[500] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
            <div role="dialog" aria-modal="true" className="glass-strong sp-rise relative flex max-h-[90dvh] w-full flex-col rounded-2xl" style={{ maxWidth: width }}>
                <div className="flex items-start justify-between gap-4 px-6 pb-4 pt-6">
                    <div className="min-w-0">
                        <h3 className="text-[17px] font-semibold tracking-[-0.02em] text-fg">{title}</h3>
                        {description && <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: "var(--text-3)" }}>{description}</p>}
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-tint/10" style={{ color: "var(--text-3)" }}>
                        <X size={16} />
                    </button>
                </div>
                <div className="sp-scroll min-h-0 flex-1 overflow-y-auto px-6 pb-6">{children}</div>
                {footer && (
                    <div className="flex flex-wrap items-center justify-end gap-2 border-t px-6 py-4" style={{ borderColor: "var(--line)" }}>
                        {footer}
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
}

/* ───────────────────────── Toasts ───────────────────────── */

type ToastItem = { id: number; title: string; description?: string; tone: "success" | "info" | "warning" | "error" };
const TOAST_MS: Record<ToastItem["tone"], number> = { success: 3800, info: 4500, warning: 6500, error: 8000 };

export function toast(title: string, opts: { description?: string; tone?: ToastItem["tone"] } = {}) {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("sp:toast", { detail: { title, ...opts } }));
}

export function Toaster() {
    const [items, setItems] = useState<ToastItem[]>([]);
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);
    useEffect(() => {
        const onToast = (e: Event) => {
            const d = (e as CustomEvent).detail;
            const id = Date.now() + Math.random();
            const tone: ToastItem["tone"] = d.tone ?? "success";
            // the same message twice in a row only shows once
            setItems((prev) => (prev.some((t) => t.title === d.title && t.description === d.description) ? prev : [...prev.slice(-3), { id, title: d.title, description: d.description, tone }]));
            setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), TOAST_MS[tone]);
        };
        window.addEventListener("sp:toast", onToast);
        return () => window.removeEventListener("sp:toast", onToast);
    }, []);
    if (!mounted) return null;
    return createPortal(
        <div data-guide-allow className="pointer-events-none fixed bottom-5 left-1/2 z-[600] flex w-[min(380px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-2">
            {items.map((t) => {
                const color = t.tone === "error" ? "#EF4444" : t.tone === "warning" ? "#D97706" : t.tone === "info" ? "rgb(var(--brand))" : "#10B981";
                const Icon = t.tone === "error" || t.tone === "warning" ? AlertTriangle : t.tone === "info" ? Info : CheckCircle2;
                return (
                    <div
                        key={t.id}
                        role={t.tone === "error" || t.tone === "warning" ? "alert" : "status"}
                        className="glass-strong sp-rise pointer-events-auto flex items-start gap-3 rounded-2xl px-4 py-3"
                        style={t.tone === "error" || t.tone === "warning" ? { boxShadow: `inset 3px 0 0 ${color}` } : undefined}
                    >
                        <Icon size={16} className="mt-0.5 shrink-0" style={{ color }} />
                        <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold text-fg">{t.title}</p>
                            {t.description && <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: "var(--text-3)" }}>{t.description}</p>}
                            {t.tone !== "success" && /upgrade|plan allows|plan includes|plan and above|plan or higher|on the (basic|growth|enterprise)/i.test(`${t.title} ${t.description ?? ""}`) && (
                                <button
                                    type="button"
                                    className="mt-1.5 text-[12px] font-semibold text-brand hover:underline"
                                    onClick={() => {
                                        window.dispatchEvent(new CustomEvent("sp:open-upgrade"));
                                        setItems((prev) => prev.filter((x) => x.id !== t.id));
                                    }}
                                >
                                    See plans
                                </button>
                            )}
                        </div>
                        <button type="button" aria-label="Dismiss" onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))} className="-mr-1 shrink-0 rounded-md p-1 text-fg-3 hover:bg-tint/10 hover:text-fg">
                            <X size={13} />
                        </button>
                    </div>
                );
            })}
        </div>,
        document.body,
    );
}

/** Save bar used by every settings page. It stays at the bottom of the screen unless `floating` is false. */
export function SaveBar({ onSave, onReset, saving, note, floating = true }: { onSave: () => void; onReset?: () => void; saving?: boolean; note?: string; floating?: boolean }) {
    return (
        <div className={cx("glass-strong flex flex-col gap-3 rounded-2xl px-4 py-3 sm:flex-row sm:items-center sm:justify-between lg:mr-[76px]", floating && "sticky bottom-0 z-20")}>
            <p className="hidden text-[12px] sm:block" style={{ color: "var(--text-3)" }}>{note ?? "Changes apply to this workspace."}</p>
            <div className="flex items-center justify-end gap-2">
                {onReset && (
                    <Button variant="ghost" size="sm" onClick={onReset}>
                        Discard
                    </Button>
                )}
                <Button variant="primary" size="sm" icon={Check} loading={saving} onClick={onSave}>
                    Save changes
                </Button>
            </div>
        </div>
    );
}

/** Locale-stable date formatting (same output on server and client). */
export function fmtDate(iso: string | number | Date, withTime = false) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) });
}
