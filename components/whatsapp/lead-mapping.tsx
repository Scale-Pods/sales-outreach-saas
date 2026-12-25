"use client";

import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import { GripVertical, Plus, X } from "lucide-react";
import { Badge, Button, Input, Select, cx } from "@/components/saas/ui";
import { customColumns, customCount, remap, type LeadMapping, type LeadTarget } from "@/lib/leads/lead-rows";
import { MAX_CUSTOM_FIELDS } from "@/lib/leads/limits";

/**
 * What goes where, before anything is saved: the lead's fields on one side, the file's own columns on
 * the other. Drag a column onto a field or pick it from the field's list. Only the WhatsApp number is
 * needed. Custom fields are added one at a time, each with a name of its own.
 */
type FieldRow = { target: LeadTarget; label: string };
const NUMBERS: FieldRow[] = [
    { target: "phone", label: "WhatsApp number 1" },
    { target: "phone_2", label: "WhatsApp number 2" },
    { target: "phone_3", label: "WhatsApp number 3" },
];
const NAMES: FieldRow[] = [
    { target: "full_name", label: "Full name" },
    { target: "first_name", label: "First name" },
    { target: "last_name", label: "Last name" },
];
const DETAILS: FieldRow[] = [
    { target: "dial_code", label: "Phone country code" },
    { target: "country", label: "Country" },
    { target: "state", label: "State or region" },
    { target: "city", label: "City" },
    { target: "timezone", label: "Time zone" },
    { target: "company", label: "Company" },
    { target: "job_title", label: "Job title" },
    { target: "email", label: "Email" },
    { target: "website", label: "Website" },
];
const LABEL = Object.fromEntries([...NUMBERS, ...NAMES, ...DETAILS].map((f) => [f.target, f.label])) as Record<string, string>;
const NONE = "__none__";
const ACCENT = "#10B981";

export function LeadMappingEditor({
    headers,
    rows,
    map,
    names,
    disabled,
    onChange,
}: {
    headers: string[];
    rows: string[][];
    map: LeadMapping;
    /** what each custom field is called, by column, in the order they were added */
    names: Record<string, string>;
    disabled: boolean;
    onChange: (map: LeadMapping, names: Record<string, string>) => void;
}) {
    const [dragging, setDragging] = useState<string | null>(null);
    const [over, setOver] = useState<string | null>(null);
    /** optional fields opened with a click, to pick their column from the list */
    const [opened, setOpened] = useState<LeadTarget[]>([]);
    const [fresh, setFresh] = useState<string | null>(null);

    const samples = useMemo(() => Object.fromEntries(headers.map((h, i) => [h, [...new Set(rows.slice(0, 200).map((r) => r[i]).filter(Boolean))].slice(0, 3).map((v) => v.slice(0, 60))])), [headers, rows]);
    const columnOf = (t: LeadTarget) => headers.find((h) => map[h] === t);
    const custom = customColumns(headers, map, names);
    const used = customCount(map);
    const unused = headers.filter((h) => (map[h] ?? "skip") === "skip");
    const next = unused.find((h) => samples[h].length) ?? unused[0];
    const full = used >= MAX_CUSTOM_FIELDS;

    const without = (n: Record<string, string>, h: string) => Object.fromEntries(Object.entries(n).filter(([k]) => k !== h));
    const place = (target: LeadTarget, header: string | null) => {
        const before = columnOf(target);
        if (header === before || (!header && !before)) return;
        if (!header) return onChange({ ...map, [before!]: "skip" }, names);
        onChange(remap(map, header, target), without(names, header));
    };
    const addCustom = (header: string | undefined) => {
        if (!header || full || map[header] === "custom") return;
        onChange({ ...map, [header]: "custom" }, { ...without(names, header), [header]: "" });
        setFresh(header);
    };
    /** another column for a custom field that keeps its name and its place in the list */
    const swapCustom = (from: string, to: string) => {
        if (from === to || map[to] === "custom") return;
        const order = custom.map((h) => (h === from ? [to, names[from] ?? ""] : [h, names[h] ?? ""]));
        onChange({ ...map, [from]: "skip", [to]: "custom" }, Object.fromEntries(order));
    };
    const drop = (h: string) => onChange({ ...map, [h]: "skip" }, without(names, h));

    const zone = (id: string, onDrop: (header: string) => void) => ({
        onDragOver: (e: DragEvent) => {
            if (!dragging || disabled) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move" as const;
            if (over !== id) setOver(id);
        },
        onDragLeave: (e: DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === id ? null : o));
        },
        onDrop: (e: DragEvent) => {
            e.preventDefault();
            if (dragging && !disabled) onDrop(dragging);
            setOver(null);
            setDragging(null);
        },
    });
    const lit = (id: string) => (over === id ? { borderColor: ACCENT, background: "rgba(16,185,129,0.08)" } : dragging ? { borderColor: "var(--line-strong)", borderStyle: "dashed" } : { borderColor: "var(--line)" });
    const columnOptions = (own: string | undefined, none: string | null) => [
        ...(none ? [{ value: NONE, label: none }] : []),
        ...headers.map((h) => ({ value: h, label: h, hint: [samples[h][0] ? `Like ${samples[h][0]}` : "Empty", h !== own && map[h] && map[h] !== "skip" ? `now ${map[h] === "custom" ? "a custom field" : LABEL[map[h]]}` : ""].filter(Boolean).join(", ") })),
    ];

    const field = ({ target, label }: FieldRow) => {
        const column = columnOf(target);
        const needed = target === "phone";
        return (
            <div key={target} {...zone(target, (h) => place(target, h))} className="grid gap-2 rounded-xl border px-3 py-2.5 transition-colors duration-150 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center" style={lit(target)}>
                <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                        {label}
                        {needed && <Badge tone={column ? "green" : "amber"}>Needed</Badge>}
                    </p>
                    <p className="truncate text-[12px] text-fg-3">{column ? samples[column].join(" · ") || "Empty column" : over === target ? "Drop it here" : needed ? "Choose the column with the numbers" : "Not in your file"}</p>
                </div>
                <Select value={column ?? NONE} disabled={disabled} onChange={(e) => place(target, e.target.value === NONE ? null : e.target.value)} options={columnOptions(column, needed && column ? null : "None")} aria-label={`Column for ${label}`} />
            </div>
        );
    };
    // nothing may move while a column is being dragged, or it lands on the field that slid under it:
    // the optional fields without a column are small places to drop on, always there
    const inUse = (f: FieldRow) => Boolean(columnOf(f.target)) || opened.includes(f.target);
    const details = DETAILS.filter(inUse);
    const rest = DETAILS.filter((f) => !inUse(f));

    return (
        <div className="grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
            {/* the file's columns */}
            <aside {...zone("columns", drop)} className="hidden self-start rounded-xl border p-2.5 transition-colors lg:sticky lg:top-3 lg:block" style={lit("columns")}>
                <p className="px-1 text-[12.5px] font-semibold text-fg">Your columns</p>
                <p className="mb-2 px-1 text-[11.5px] text-fg-3">{over === "columns" ? "Drop it here to leave it out" : "Drag one onto a field"}</p>
                <div className="max-h-[460px] space-y-1 overflow-y-auto">
                    {headers.map((h) => {
                        const t = map[h] ?? "skip";
                        return (
                            <div
                                key={h}
                                draggable={!disabled}
                                onDragStart={(e) => {
                                    e.dataTransfer.effectAllowed = "move";
                                    e.dataTransfer.setData("text/plain", h);
                                    // after the browser took its picture of the chip, or the page moving under it cancels the drag
                                    setTimeout(() => setDragging(h), 0);
                                }}
                                onDragEnd={() => (setDragging(null), setOver(null))}
                                title={samples[h].join(" · ") || "Empty column"}
                                className={cx("flex cursor-grab items-center gap-1.5 rounded-lg px-1.5 py-1.5 transition-all hover:bg-tint/[0.05] active:cursor-grabbing", dragging === h && "opacity-40")}
                                style={{ background: t === "skip" ? "var(--line)" : undefined }}
                            >
                                <GripVertical size={13} className="shrink-0 text-fg-3" />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[12.5px] text-fg">{h}</span>
                                    <span className="block truncate text-[11px] text-fg-3">{t === "skip" ? "Not imported" : t === "custom" ? names[h]?.trim() || "Custom field" : LABEL[t]}</span>
                                </span>
                            </div>
                        );
                    })}
                </div>
            </aside>

            {/* the lead's fields */}
            <div className="min-w-0 space-y-5">
                <Group title="WhatsApp numbers" hint="Number 2 and 3 are only used when the one before isn't on WhatsApp.">
                    {NUMBERS.map(field)}
                </Group>
                <Group title="Name" hint="Any of these is enough. Nobody is left out for a missing last name.">
                    {NAMES.map(field)}
                </Group>
                <Group title="Details" hint="All optional. Country, state or city help send at each lead's local time.">
                    {details.map(field)}
                    {rest.length > 0 && (
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Optional fields without a column">
                            {rest.map((f) => (
                                <button
                                    key={f.target}
                                    type="button"
                                    disabled={disabled}
                                    onClick={() => setOpened((o) => [...o, f.target])}
                                    {...zone(f.target, (h) => place(f.target, h))}
                                    aria-label={`Add ${f.label}`}
                                    className="inline-flex items-center gap-1 rounded-lg border border-dashed px-2.5 py-2 text-[12.5px] text-fg-2 transition-colors hover:bg-tint/[0.04] hover:text-fg disabled:opacity-50"
                                    style={over === f.target ? { borderColor: ACCENT, background: "rgba(16,185,129,0.08)" } : { borderColor: "var(--line-strong)" }}
                                >
                                    <Plus size={12} /> {f.label}
                                </button>
                            ))}
                        </div>
                    )}
                </Group>
                <Group title="Custom fields" hint="Anything else your message needs, like an amount or a due date." side={used ? `${used} of ${MAX_CUSTOM_FIELDS}` : undefined}>
                    {custom.map((h) => (
                        <div key={h} {...zone(`custom:${h}`, (x) => swapCustom(h, x))} className="grid gap-2 rounded-xl border px-3 py-2.5 transition-colors animate-in fade-in-0 slide-in-from-top-1 duration-150 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:items-center" style={lit(`custom:${h}`)}>
                            <Input autoFocus={h === fresh} value={names[h] ?? ""} maxLength={40} placeholder={`Name it, or keep ${h.slice(0, 40)}`} disabled={disabled} onChange={(e) => onChange(map, { ...names, [h]: e.target.value })} aria-label={`Name for the custom field from ${h}`} />
                            <Select value={h} disabled={disabled} onChange={(e) => swapCustom(h, e.target.value)} options={columnOptions(h, null).filter((o) => o.value === h || map[o.value] !== "custom")} aria-label={`Column for ${names[h] || h}`} />
                            <Button size="sm" variant="ghost" icon={X} disabled={disabled} onClick={() => drop(h)} aria-label={`Remove ${names[h] || h}`}>
                                <span className="sm:hidden">Remove</span>
                            </Button>
                        </div>
                    ))}
                    {!full && next && (
                        <button
                            type="button"
                            disabled={disabled}
                            onClick={() => addCustom(next)}
                            {...zone("add", addCustom)}
                            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed px-3 py-2.5 text-[12.5px] font-medium text-fg-2 transition-colors hover:bg-tint/[0.04] hover:text-fg disabled:opacity-50"
                            style={over === "add" ? { borderColor: ACCENT, background: "rgba(16,185,129,0.08)" } : { borderColor: "var(--line-strong)" }}
                        >
                            <Plus size={14} /> {over === "add" ? "Drop to add it" : custom.length ? "Add another custom field" : "Add a custom field"}
                        </button>
                    )}
                    {full && <p className="text-[12px] text-fg-3">That&apos;s all {MAX_CUSTOM_FIELDS} custom fields. Remove one to use another column.</p>}
                </Group>
                {unused.length > 0 && (
                    <p className="text-[12px] text-fg-3 lg:hidden">
                        Not imported: {unused.slice(0, 12).join(", ")}
                        {unused.length > 12 ? ` and ${unused.length - 12} more` : ""}
                    </p>
                )}
            </div>
        </div>
    );
}

function Group({ title, hint, side, children }: { title: string; hint: string; side?: string; children: ReactNode }) {
    return (
        <section className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-fg">{title}</p>
                    <p className="text-[12px] text-fg-3">{hint}</p>
                </div>
                {side && <span className="shrink-0 text-[12px] tabular-nums text-fg-3">{side}</span>}
            </div>
            {children}
        </section>
    );
}
