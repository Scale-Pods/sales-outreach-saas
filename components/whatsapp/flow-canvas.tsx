"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, CalendarClock, CircleCheck, Clock, Copy, Settings2, GripVertical, MessageSquareText, Plus, Scan, Search, Trash2, TriangleAlert, Users, ZoomIn, ZoomOut } from "lucide-react";
import { Badge, Input, cx } from "@/components/saas/ui";
import { Tip } from "@/components/whatsapp/hint";
import { stepWhen } from "@/components/whatsapp/schedule-text";
import { MAX_STEPS, gapToIndex, placeText } from "@/lib/whatsapp/flow";
import type { EditorStep, EditorTemplate } from "@/components/whatsapp/campaign-editor";

/**
 * The outreach as a flow, top to bottom: who gets it, when it may send, then each day's message with
 * the wait before it. Templates are dragged in from the list, messages are dragged to another place,
 * and every drag has a button and a key that do the same (Alt with the up and down arrows).
 */
export type FlowSelection = "start" | "rules" | string;
export type StepView = { sends: number; skips: number; total: number; text: string; problem: string | null };
type Drag = { kind: "step"; from: number } | { kind: "template"; key: string };

const ACCENT = "#10B981";
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 1.5;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
/** The words on a template's buttons, shown under its message like on the phone. */
const buttonTexts = (t?: EditorTemplate) => (t?.components ?? []).flatMap((c: any) => (String(c?.type).toUpperCase() === "BUTTONS" ? (c.buttons ?? []).map((b: any) => String(b?.text ?? "")) : [])).filter(Boolean) as string[];
export const templateKey = (t: { name: string; language?: string | null }) => `${t.name}|${t.language || "en"}`;
/** "sales_payment_reminder" → "Payment reminder" */
export const templateTitle = (name: string) => {
    const s = name.replace(/^sales_/, "").replace(/_+/g, " ").trim();
    return s ? s[0].toUpperCase() + s.slice(1) : name;
};

export function FlowCanvas({
    steps,
    views,
    templates,
    selected,
    onSelect,
    locked,
    start,
    rules,
    end,
    zone,
    onInsert,
    onReplace,
    onMove,
    onDuplicate,
    onRemove,
    onWait,
    showTemplates = true,
    tools,
}: {
    steps: EditorStep[];
    views: StepView[];
    templates: EditorTemplate[];
    selected: FlowSelection;
    onSelect: (s: FlowSelection) => void;
    locked: boolean;
    start: { title: string; detail: string; warn: boolean };
    rules: { title: string; detail: string };
    end: string;
    /** the campaign's time zone, for steps that go out on a date */
    zone: string;
    /** adds a message at a place; an empty template key leaves the choice to the panel */
    onInsert: (at: number, template: string) => void;
    onReplace: (at: number, template: string) => void;
    /** false when the person decided against it */
    onMove: (from: number, to: number) => boolean | Promise<boolean>;
    onDuplicate: (at: number) => void;
    onRemove: (at: number) => void;
    onWait: (at: number, wait: { delay_days?: number; delay_hours?: number }) => void;
    showTemplates?: boolean;
    /** more buttons for the canvas toolbar */
    tools?: ReactNode;
}) {
    const [zoom, setZoom] = useState(1);
    const view = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
    const [panning, setPanning] = useState(false);
    // ctrl or command with the wheel (and a trackpad pinch) zooms the flow, not the whole page
    useEffect(() => {
        const el = view.current;
        if (!el) return;
        const wheel = (e: WheelEvent) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            setZoom((z) => clampZoom(z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)));
        };
        el.addEventListener("wheel", wheel, { passive: false });
        return () => el.removeEventListener("wheel", wheel);
    }, []);
    // dragging the empty canvas moves around it; nodes and controls keep their own drag and click
    const startPan = (e: PointerEvent<HTMLDivElement>) => {
        const el = e.currentTarget;
        if (e.button !== 0 || e.pointerType !== "mouse" || (e.target as Element).closest('button, input, select, textarea, a, [role="button"]')) return;
        pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
        el.setPointerCapture(e.pointerId);
        setPanning(true);
    };
    const movePan = (e: PointerEvent<HTMLDivElement>) => {
        const from = pan.current;
        if (!from) return;
        e.currentTarget.scrollLeft = from.left - (e.clientX - from.x);
        e.currentTarget.scrollTop = from.top - (e.clientY - from.y);
    };
    const endPan = () => {
        pan.current = null;
        setPanning(false);
    };
    /** the whole flow in view, never bigger than life */
    const fit = () => {
        const v = view.current;
        const c = content.current;
        if (!v || !c) return;
        const natural = c.getBoundingClientRect().height / zoom;
        setZoom(clampZoom(Math.min(1, (v.clientHeight - 88) / natural)));
        v.scrollTo({ top: 0, left: 0 });
    };
    // the picked node, or a message just added, is brought into view
    useEffect(() => {
        const v = view.current;
        const node = v?.querySelector<HTMLElement>(`[data-node="${selected}"]`);
        if (!v || !node || v.scrollHeight <= v.clientHeight) return;
        const a = v.getBoundingClientRect();
        const b = node.getBoundingClientRect();
        if (b.top < a.top + 8) v.scrollBy({ top: b.top - a.top - 16, behavior: "smooth" });
        else if (b.bottom > a.bottom - 56) v.scrollBy({ top: Math.min(b.bottom - a.bottom + 64, b.top - a.top - 16), behavior: "smooth" });
    }, [selected, steps.length]);
    const [drag, setDrag] = useState<Drag | null>(null);
    const [overGap, setOverGap] = useState<number | null>(null);
    const [overNode, setOverNode] = useState<number | null>(null);
    const [said, setSaid] = useState("");
    const full = steps.length >= MAX_STEPS;

    const begin = (e: DragEvent, d: Drag) => {
        e.dataTransfer.effectAllowed = d.kind === "step" ? "move" : "copy";
        // a type of its own, so a drop on a text box elsewhere doesn't paste it
        e.dataTransfer.setData("application/x-wa-flow", d.kind === "step" ? `step ${d.from + 1}` : d.key);
        // the node must still be there when the browser takes its picture
        setTimeout(() => setDrag(d), 0);
    };
    const finish = () => {
        setDrag(null);
        setOverGap(null);
        setOverNode(null);
    };
    const canDrop = (gap: number) => drag !== null && (drag.kind === "template" ? !full : gapToIndex(drag.from, gap) !== drag.from);
    const dropOnGap = (gap: number) => {
        if (drag && canDrop(gap)) {
            if (drag.kind === "template") onInsert(gap, drag.key);
            else void move(drag.from, gapToIndex(drag.from, gap));
        }
        finish();
    };
    const move = async (from: number, to: number) => {
        if (to < 0 || to >= steps.length) return;
        if (!(await onMove(from, to))) return;
        setSaid(`Message moved to step ${to + 1} of ${steps.length}`);
    };

    const gap = (at: number, wait?: ReactNode) => {
        const open = canDrop(at);
        return (
            <div
                className="relative flex flex-col items-center"
                onDragOver={(e) => {
                    if (!open) return;
                    e.preventDefault();
                    if (overGap !== at) setOverGap(at);
                }}
                onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOverGap(null)}
                onDrop={(e) => (e.preventDefault(), dropOnGap(at))}
            >
                <Line />
                {wait}
                {wait && <Line />}
                {open ? (
                    <div className={cx("w-full rounded-xl border-2 border-dashed px-3 text-center text-[12px] transition-all duration-150", overGap === at ? "py-5 font-semibold text-fg" : "py-2 text-fg-3")} style={{ borderColor: overGap === at ? ACCENT : "var(--line-strong)", background: overGap === at ? `${ACCENT}14` : "transparent" }}>
                        Drop here for step {drag!.kind === "step" ? gapToIndex(drag!.from, at) + 1 : at + 1}
                    </div>
                ) : (
                    !locked &&
                    !full &&
                    !drag && (
                        <button type="button" onClick={() => onInsert(at, "")} title="Add a message here" data-guide={at === steps.length ? "wa-editor-add" : undefined} aria-label={at === steps.length ? "Add a message at the end" : `Add a message before step ${at + 1}`} className="flex h-6 w-6 items-center justify-center rounded-full border text-fg-3 transition-all hover:scale-110 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50" style={{ borderColor: "var(--line-strong)", background: "rgb(var(--surface))" }}>
                            <Plus size={13} />
                        </button>
                    )
                )}
                <Line />
            </div>
        );
    };

    return (
        <>
            {!locked && showTemplates && <Palette templates={templates} full={full} onAdd={(key) => onInsert(steps.length, key)} onDragStart={(e, key) => begin(e, { kind: "template", key })} onDragEnd={finish} />}
            <div className="relative min-w-0 lg:min-h-0">
            <div
                ref={view}
                onPointerDown={startPan}
                onPointerMove={movePan}
                onPointerUp={endPan}
                onPointerCancel={endPan}
                className={cx("rounded-2xl border px-3 py-4 sm:px-6 lg:h-full lg:overflow-auto lg:overscroll-contain lg:pb-16", panning ? "cursor-grabbing select-none" : "lg:cursor-grab")}
                style={{ borderColor: "var(--line)", backgroundImage: "radial-gradient(var(--line-strong) 1px, transparent 1px)", backgroundSize: `${18 * zoom}px ${18 * zoom}px`, backgroundAttachment: "local" }}
            >
                <p className="sr-only" role="status" aria-live="polite">
                    {said}
                </p>
                <div ref={content} className="mx-auto flex w-full max-w-[400px] cursor-auto flex-col items-stretch" style={{ zoom }}>
                    <SmallNode id="start" icon={Users} title={start.title} detail={start.detail} warn={start.warn} active={selected === "start"} onClick={() => onSelect("start")} />
                    <Connector />
                    <SmallNode id="rules" icon={CalendarClock} title={rules.title} detail={rules.detail} active={selected === "rules"} onClick={() => onSelect("rules")} />
                    {steps.map((s, i) => {
                        const v = views[i];
                        const isOver = overNode === i && drag?.kind === "template";
                        const tpl = templates.find((t) => templateKey(t) === templateKey({ name: s.template, language: s.language }));
                        const onKey = (e: KeyboardEvent) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === "Enter" || e.key === " ") (e.preventDefault(), onSelect(s.uid));
                            if (e.altKey && !locked && (e.key === "ArrowUp" || e.key === "ArrowDown")) (e.preventDefault(), void move(i, i + (e.key === "ArrowUp" ? -1 : 1)));
                        };
                        return (
                            <Fragment key={s.uid}>
                                {gap(i, i > 0 ? <Wait step={s} index={i} zone={zone} locked={locked} onWait={onWait} onOpen={() => onSelect(s.uid)} /> : undefined)}
                                <div
                                    role="button"
                                    tabIndex={0}
                                    data-node={s.uid}
                                    data-guide="wa-editor-message"
                                    aria-pressed={selected === s.uid}
                                    aria-label={`Step ${i + 1}, ${placeText(steps, i, zone)}: ${s.template ? templateTitle(s.template) : "no template yet"}. Alt and arrow keys move it`}
                                    draggable={!locked}
                                    onDragStart={(e) => begin(e, { kind: "step", from: i })}
                                    onDragEnd={finish}
                                    onDragOver={(e) => {
                                        if (drag?.kind !== "template") return;
                                        e.preventDefault();
                                        if (overNode !== i) setOverNode(i);
                                    }}
                                    onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOverNode(null)}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        if (drag?.kind === "template") onReplace(i, drag.key);
                                        finish();
                                    }}
                                    onClick={() => onSelect(s.uid)}
                                    onKeyDown={onKey}
                                    className={cx(
                                        "group relative cursor-pointer rounded-2xl border p-3.5 text-left shadow-sm outline-none transition-all duration-200 animate-in fade-in-0 zoom-in-95 hover:shadow-md focus-visible:ring-2 focus-visible:ring-emerald-500/50",
                                        drag?.kind === "step" && drag.from === i && "opacity-40",
                                    )}
                                    style={{ background: "rgb(var(--surface))", borderColor: isOver || selected === s.uid ? ACCENT : v?.problem ? "rgb(var(--warning) / 0.6)" : "var(--line-strong)", boxShadow: selected === s.uid ? `0 0 0 3px ${ACCENT}26` : undefined }}
                                >
                                    <div className="flex items-start gap-2.5">
                                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `${ACCENT}1f`, color: ACCENT }}>
                                            <MessageSquareText size={17} />
                                        </span>
                                        <div className="min-w-0 flex-1">
                                            <p className="text-[11.5px] font-medium text-fg-3">
                                                {placeText(steps, i, zone)} · Step {i + 1}
                                            </p>
                                            <p className="truncate text-[14px] font-semibold text-fg">{s.template ? templateTitle(s.template) : "Choose a template"}</p>
                                        </div>
                                        {!locked && <GripVertical size={16} className="mt-1 shrink-0 cursor-grab text-fg-3 opacity-50 transition-opacity group-hover:opacity-100" aria-hidden />}
                                    </div>
                                    {v?.text && (
                                        // the message the way it reads on the phone, since that's what gets checked
                                        <div className="mt-2.5 rounded-xl rounded-tl-sm border px-3 py-2" style={{ background: `${ACCENT}12`, borderColor: `${ACCENT}33` }}>
                                            <p className="line-clamp-2 text-[12.5px] leading-[18px] text-fg-2">{v.text}</p>
                                            {buttonTexts(tpl).length > 0 && (
                                                <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 border-t pt-1.5 text-[11.5px] font-medium" style={{ borderColor: `${ACCENT}33`, color: ACCENT }}>
                                                    {buttonTexts(tpl).map((t, k) => (
                                                        <span key={k}>{t}</span>
                                                    ))}
                                                </p>
                                            )}
                                        </div>
                                    )}
                                    <div className="mt-2.5 flex min-h-[28px] flex-wrap items-center gap-1.5">
                                        {tpl && tpl.status !== "APPROVED" && <Badge tone="amber">In review at Meta</Badge>}
                                        {v?.problem ? (
                                            <span className="flex min-w-0 items-center gap-1 text-[12px] text-warning">
                                                <TriangleAlert size={12} className="shrink-0" /> <span className="truncate">{v.problem}</span>
                                            </span>
                                        ) : (
                                            v &&
                                            v.total > 0 && (
                                                <>
                                                    <Badge tone="green">{v.sends.toLocaleString()} get it</Badge>
                                                    {v.skips > 0 && <Badge tone="amber">{v.skips.toLocaleString()} skipped</Badge>}
                                                </>
                                            )
                                        )}
                                        {!locked && (
                                            <span className="ml-auto flex gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
                                                <NodeAction icon={ArrowUp} label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, i - 1)} />
                                                <NodeAction icon={ArrowDown} label={`Move step ${i + 1} down`} disabled={i === steps.length - 1} onClick={() => move(i, i + 1)} />
                                                <NodeAction icon={Copy} label={`Copy step ${i + 1}`} disabled={full} onClick={() => onDuplicate(i)} />
                                                <NodeAction icon={Trash2} label={`Remove step ${i + 1}`} disabled={steps.length === 1} onClick={() => onRemove(i)} />
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </Fragment>
                        );
                    })}
                    {gap(steps.length)}
                    <div className="mx-auto flex max-w-full items-center gap-2 rounded-full border px-3.5 py-2 text-[12.5px] text-fg-2" style={{ borderColor: "var(--line-strong)", background: "rgb(var(--surface))" }}>
                        <CircleCheck size={15} className="shrink-0" style={{ color: ACCENT }} />
                        <span className="min-w-0">{end}</span>
                    </div>
                </div>
            </div>
            <div role="toolbar" aria-label="Canvas tools" className="absolute bottom-3 left-3 z-10 hidden items-center gap-0.5 rounded-xl border p-1 shadow-lg lg:flex" style={{ borderColor: "var(--line-strong)", background: "rgb(var(--surface))" }}>
                <ToolButton icon={ZoomOut} label="Zoom out" disabled={zoom <= MIN_ZOOM} onClick={() => setZoom((z) => clampZoom(z - 0.1))} />
                <Tip text="Back to full size. Ctrl and scroll zooms, dragging the empty canvas moves it">
                    <button type="button" onClick={() => setZoom(1)} aria-label="Reset zoom" className="h-8 min-w-[46px] rounded-lg text-[12px] tabular-nums text-fg-2 hover:bg-tint/[0.07] hover:text-fg">
                        {Math.round(zoom * 100)}%
                    </button>
                </Tip>
                <ToolButton icon={ZoomIn} label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => setZoom((z) => clampZoom(z + 0.1))} />
                <ToolButton icon={Scan} label="Fit the whole flow" onClick={fit} />
                {tools}
            </div>
            </div>
        </>
    );
}

const Line = () => <span className="block h-4 w-px" style={{ background: "var(--line-strong)" }} aria-hidden />;
const Connector = () => (
    <span className="flex justify-center" aria-hidden>
        <Line />
    </span>
);

/** A square button on the canvas toolbar; `on` shows a switch that is turned on. */
export function ToolButton({ icon: Icon, label, on, disabled, onClick }: { icon: typeof Copy; label: string; on?: boolean; disabled?: boolean; onClick: () => void }) {
    return (
        <Tip text={label}>
            <button type="button" aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick} className={cx("flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-tint/[0.07] hover:text-fg disabled:pointer-events-none disabled:opacity-30", on ? "bg-tint/[0.08] text-fg" : "text-fg-3")}>
                <Icon size={15} />
            </button>
        </Tip>
    );
}

function NodeAction({ icon: Icon, label, disabled, onClick }: { icon: typeof Copy; label: string; disabled?: boolean; onClick: () => void }) {
    return (
        <Tip text={label}>
            <button
                type="button"
                aria-label={label}
                disabled={disabled}
                onClick={(e) => {
                    e.stopPropagation();
                    onClick();
                }}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-3 transition-colors hover:bg-tint/[0.07] hover:text-fg disabled:pointer-events-none disabled:opacity-30"
            >
                <Icon size={14} />
            </button>
        </Tip>
    );
}

function SmallNode({ id, icon: Icon, title, detail, warn, active, onClick }: { id: string; icon: typeof Users; title: string; detail: string; warn?: boolean; active: boolean; onClick: () => void }) {
    return (
        <button
            type="button"
            data-node={id}
            data-guide={`wa-editor-${id}`}
            aria-pressed={active}
            onClick={onClick}
            className="flex w-full items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left shadow-sm transition-all duration-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
            style={{ background: "rgb(var(--surface))", borderColor: active ? ACCENT : warn ? "rgb(var(--warning) / 0.6)" : "var(--line-strong)", boxShadow: active ? `0 0 0 3px ${ACCENT}26` : undefined }}
        >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-2" style={{ background: "var(--line)" }}>
                <Icon size={16} />
            </span>
            <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-semibold text-fg">{title}</span>
                <span className={cx("line-clamp-2 text-[12px] leading-[17px]", warn ? "text-warning" : "text-fg-3")}>{detail}</span>
            </span>
        </button>
    );
}

/** The wait before a message, changed in place. Days, hours or a date of its own are set in the panel. */
function Wait({ step, index, zone, locked, onWait, onOpen }: { step: EditorStep; index: number; zone: string; locked: boolean; onWait: (at: number, w: { delay_days?: number; delay_hours?: number }) => void; onOpen: () => void }) {
    const own = step.schedule_mode === "window" || step.schedule_mode === "exact";
    const box = "h-6 w-10 rounded-md border bg-transparent text-center text-[12.5px] tabular-nums text-fg outline-none focus:border-emerald-500";
    return (
        <div className="flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] text-fg-2" style={{ borderColor: "var(--line-strong)", background: "rgb(var(--surface))" }}>
            {own ? <CalendarClock size={13} className="shrink-0" style={{ color: ACCENT }} /> : <Clock size={13} className="shrink-0 text-fg-3" />}
            {locked ? (
                <span className="min-w-0 truncate">{stepWhen(step, zone)}</span>
            ) : own ? (
                <button type="button" onClick={onOpen} className="min-w-0 truncate hover:text-fg hover:underline" aria-label={`Change when step ${index + 1} goes out`}>
                    {stepWhen(step, zone)}
                </button>
            ) : (
                <>
                    Wait
                    <input type="number" min={0} max={60} value={step.delay_days} onFocus={(e) => e.target.select()} onChange={(e) => onWait(index, { delay_days: Math.max(0, Math.min(60, Math.floor(Number(e.target.value)) || 0)) })} className={box} style={{ borderColor: "var(--line-strong)" }} aria-label={`Days to wait before step ${index + 1}`} />
                    {step.delay_days === 1 ? "day" : "days"}
                    <input type="number" min={0} max={23} value={step.delay_hours} onFocus={(e) => e.target.select()} onChange={(e) => onWait(index, { delay_hours: Math.max(0, Math.min(23, Math.floor(Number(e.target.value)) || 0)) })} className={box} style={{ borderColor: "var(--line-strong)" }} aria-label={`Hours to wait before step ${index + 1}`} />
                    {step.delay_hours === 1 ? "hour" : "hours"}
                    <Tip text="Set days or a date instead">
                        <button type="button" onClick={onOpen} aria-label={`Set days or a date for step ${index + 1}`} className="-mr-1.5 flex h-6 w-6 items-center justify-center rounded-full text-fg-3 transition-colors hover:bg-tint/[0.07] hover:text-fg">
                            <Settings2 size={13} />
                        </button>
                    </Tip>
                </>
            )}
        </div>
    );
}

/** The workspace's templates, to drag into the flow or add with a press. Wide screens only; elsewhere the step panel picks. */
function Palette({ templates, full, onAdd, onDragStart, onDragEnd }: { templates: EditorTemplate[]; full: boolean; onAdd: (key: string) => void; onDragStart: (e: DragEvent, key: string) => void; onDragEnd: () => void }) {
    const [q, setQ] = useState("");
    const list = useMemo(() => {
        const words = q.trim().toLowerCase();
        return templates.filter((t) => !words || `${t.name.replace(/_/g, " ")} ${t.name} ${t.body_text ?? ""}`.toLowerCase().includes(words)).sort((a, b) => Number(b.status === "APPROVED") - Number(a.status === "APPROVED"));
    }, [templates, q]);
    return (
        <aside className="hidden min-h-0 min-w-0 flex-col gap-2.5 xl:flex" aria-label="Templates" data-guide="wa-editor-palette">
            <div>
                <p className="text-[13px] font-semibold text-fg">Templates</p>
                <p className="text-[12px] text-fg-3">Drag one into the flow.</p>
            </div>
            {templates.length > 5 && (
                <div className="relative">
                    <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-3" />
                    <Input className="!pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search templates" />
                </div>
            )}
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1">
                {list.map((t) => (
                    // not a <button>: Firefox doesn't drag those
                    <div
                        key={templateKey(t)}
                        role="button"
                        tabIndex={full ? -1 : 0}
                        aria-disabled={full}
                        draggable={!full}
                        onKeyDown={(e) => !full && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onAdd(templateKey(t)))}
                        onDragStart={(e) => onDragStart(e, templateKey(t))}
                        onDragEnd={onDragEnd}
                        onClick={() => !full && onAdd(templateKey(t))}
                        title={full ? `Up to ${MAX_STEPS} steps` : "Drag it into the flow, or press to add it at the end"}
                        className="block w-full cursor-grab rounded-xl border p-2.5 text-left transition-all duration-150 hover:-translate-y-px hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 active:cursor-grabbing aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                        style={{ borderColor: "var(--line)", background: "rgb(var(--surface))" }}
                    >
                        <span className="block truncate text-[12.5px] font-semibold text-fg">{templateTitle(t.name)}</span>
                        <span className="mt-0.5 line-clamp-2 text-[11.5px] leading-4 text-fg-3">{t.body_text || "No text saved yet"}</span>
                        <span className="mt-1.5 flex items-center gap-1.5 text-[11px] text-fg-3">
                            <span className="h-1.5 w-1.5 rounded-full" style={{ background: t.status === "APPROVED" ? ACCENT : "rgb(var(--warning))" }} />
                            {t.status === "APPROVED" ? "Approved" : "In review"} · {t.language || "en"}
                        </span>
                    </div>
                ))}
                {list.length === 0 && <p className="text-[12px] text-fg-3">{templates.length ? "No template matches." : "No templates yet. Create one under WhatsApp settings, Templates."}</p>}
            </div>
        </aside>
    );
}
