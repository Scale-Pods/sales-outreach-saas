"use client";

/**
 * The WhatsApp setup guide: a welcome window for a new workspace, a "Setup guide" button in the top
 * bar, and a card beside the thing it explains that goes from Meta's pop-up to a live campaign. It works
 * like the email guide (components/email/EmailSetupGuide). It never sends, saves or pays anything: at
 * most it opens a screen, or presses Connect with Meta, Add payment method, Verify now or Check status.
 */
import { cachedFetchJson } from "@/lib/email/client-cache";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, BookOpen, Check, CheckCircle2, ChevronDown, ChevronUp, Clock, Compass, ExternalLink, RefreshCw, Scan, TriangleAlert, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAiCopilot } from "@/components/email/AiCopilotContext";
import { AiMark } from "@/components/platform/ai-mark";
import { highlightEmailGuideTarget } from "@/lib/email/guide/guide-bus";
import { toast } from "@/components/saas/ui";
import { computeCoachAnchor, type CoachAnchor } from "@/lib/email/guide/anchor";
import { WHATSAPP_HELP_ARTICLES } from "@/lib/ai/kb/whatsapp-articles";
import { emitWaGuideShow } from "@/lib/whatsapp/guide/bus";
import {
    WA_GUIDE_STEPS,
    WA_REQUIRED_STEPS,
    countDoneWaSteps,
    getWaGuideStep,
    nextWaStep,
    type WaGuidePlace,
    type WaGuideState,
    type WaGuideStepId,
    type WaSetupStatus,
} from "@/lib/whatsapp/guide/steps";

type Guide = { openGuide: (step?: WaGuideStepId) => void };
const GuideContext = createContext<Guide | null>(null);
/** null outside the WhatsApp pages */
export const useWhatsAppGuide = () => useContext(GuideContext);

/** The first of these that is actually on screen. */
function findTarget(names: string[]): HTMLElement | null {
    for (const name of names) {
        for (const el of document.querySelectorAll<HTMLElement>(`[data-guide~="${name}"]`)) {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) return el;
        }
    }
    return null;
}

const readStatus = async (opening: boolean): Promise<WaSetupStatus | null> => {
    // shared with the getting-started card, which asks at the same moment; give up after 15 seconds
    const json = await Promise.race([
        cachedFetchJson("/api/whatsapp/setup-status", { ttlMs: 3_000, force: !opening }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000)),
    ]);
    return json?.status ? (json.status as WaSetupStatus) : null;
};

export function WhatsAppGuideProvider({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const pathname = usePathname();
    const [state, setState] = useState<WaGuideState | null>(null);
    const [status, setStatus] = useState<WaSetupStatus | null>(null);
    const [failed, setFailed] = useState(false);
    const [checking, setChecking] = useState(false);
    const [welcome, setWelcome] = useState(false);
    const [slots, setSlots] = useState<HTMLElement[]>([]);

    const save = useCallback((patch: Partial<WaGuideState>) => {
        setState((prev) => ({ status: "unseen", stepId: "connect", ...prev, ...patch }));
        void fetch("/api/whatsapp/guide", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).catch(() => undefined);
    }, []);

    const refresh = useCallback(async (show = false, opening = false) => {
        if (show) setChecking(true);
        const next = await readStatus(opening).catch(() => null);
        if (next) setStatus(next);
        setFailed(!next);
        if (show) setChecking(false);
        return next;
    }, []);

    useEffect(() => {
        let active = true;
        void Promise.all([
            fetch("/api/whatsapp/guide", { cache: "no-store" })
                .then((r) => (r.ok ? r.json() : null))
                .catch(() => null),
            refresh(false, true),
        ]).then(([guide, setup]) => {
            if (!active) return;
            const saved: WaGuideState = guide?.state ?? { status: "unseen", stepId: "connect" };
            setState(saved);
            // only a workspace that hasn't started is welcomed, and only until it answers
            if (guide?.state && saved.status === "unseen" && setup && !setup.connected && !setup.broken && !setup.campaigns) setWelcome(true);
        });
        return () => {
            active = false;
        };
    }, [refresh]);

    // the top bar's slots belong to the app shell, which is on screen before this page
    useEffect(() => setSlots(["sp-page-actions", "sp-page-actions-mobile"].map((id) => document.getElementById(id)).filter((el): el is HTMLElement => Boolean(el))), [pathname]);

    const open = state?.status === "active";

    useEffect(() => {
        if (!open) return;
        const check = () => document.visibilityState === "visible" && void refresh();
        const timer = window.setInterval(check, 8000);
        window.addEventListener("scalepods:data-mutated", check);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener("scalepods:data-mutated", check);
        };
    }, [open, refresh]);

    const openGuide = useCallback(
        (step?: WaGuideStepId) => {
            setWelcome(false);
            const saved = getWaGuideStep(state?.stepId ?? "connect");
            // a step already done isn't where anyone wants to start again
            const stepId = step ?? (status && saved.done(status) ? (nextWaStep(status, saved.id)?.id ?? saved.id) : saved.id);
            save({ status: "active", stepId });
            void refresh(true);
        },
        [refresh, save, state?.stepId, status],
    );

    const waiting = useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearInterval(waiting.current), []);

    /** Opens the page (and tab, or side of the editor) a step talks about, then points at it. */
    const show = useCallback(
        (place: WaGuidePlace) => {
            const [path, tab] = place.route.split("#");
            emitWaGuideShow({ tab, editor: place.editor, editorView: place.editorView, openEditor: Boolean(place.editor) });
            if (window.location.pathname !== path) router.push(place.route);
            window.clearInterval(waiting.current);
            let tries = 0;
            waiting.current = window.setInterval(() => {
                const el = findTarget(place.target);
                if (!el && ++tries < 40) return;
                window.clearInterval(waiting.current);
                const name = el && place.target.find((t) => el.matches(`[data-guide~="${t}"]`));
                if (!el || !name) return toast("That isn't on this screen yet", { description: "Finish the earlier steps, then press Show me again.", tone: "info" });
                highlightEmailGuideTarget(name);
                // on a phone the guide sits over the lower half, so keep the thing near the top
                if (window.innerWidth < 640) window.setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
            }, 200);
        },
        [router],
    );

    const value = useMemo(() => ({ openGuide }), [openGuide]);
    const done = status ? countDoneWaSteps(status) : 0;
    const total = WA_REQUIRED_STEPS.length;

    const pill = state && (
        <button
            type="button"
            onClick={() => (open ? save({ status: "minimized" }) : openGuide())}
            aria-expanded={open}
            aria-label="WhatsApp setup guide"
            title={done >= total ? "Open the WhatsApp setup guide" : `WhatsApp setup: ${done} of ${total} steps done`}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium tabular-nums transition-colors ${
                open ? "border-transparent bg-brand/20 text-brand" : done >= total ? "border-line bg-surface text-fg-2 hover:text-fg" : "border-transparent bg-success/10 text-success hover:border-success/50"
            }`}
        >
            <Compass size={14} />
            <span className="hidden sm:inline">Setup guide</span>
            {status && done < total && (
                <span>
                    {done}/{total}
                </span>
            )}
        </button>
    );

    return (
        <GuideContext.Provider value={value}>
            {children}
            {pill && slots.map((slot) => createPortal(pill, slot, slot.id))}
            <Welcome
                open={welcome}
                onSkip={() => {
                    setWelcome(false);
                    save({ status: "skipped" });
                }}
                onStart={() => openGuide("connect")}
            />
            {open && state && (
                <Coach
                    stepId={state.stepId}
                    status={status}
                    failed={failed}
                    checking={checking}
                    onStep={(stepId) => save({ stepId })}
                    onClose={() => save({ status: status && done >= total ? "completed" : "minimized" })}
                    onRefresh={() => void refresh(true)}
                    onShow={show}
                />
            )}
        </GuideContext.Provider>
    );
}

function Welcome({ open, onSkip, onStart }: { open: boolean; onSkip: () => void; onStart: () => void }) {
    return (
        <Dialog open={open} onOpenChange={(next) => !next && onSkip()}>
            <DialogContent data-wa-guide-welcome="true" className="sp-solid z-[120] max-w-lg grid-cols-[minmax(0,1fr)] border border-tint/[0.08] bg-surface p-5 text-fg shadow-2xl sm:p-6">
                <DialogHeader>
                    <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-xl bg-success/10 text-success">
                        <Compass className="h-5 w-5" />
                    </div>
                    <DialogTitle className="text-lg font-semibold tracking-tight text-fg">Welcome to WhatsApp in ScalePods</DialogTitle>
                    <DialogDescription className="text-xs leading-relaxed text-fg-3">
                        {WA_GUIDE_STEPS.length} steps from no number to a live campaign. Your part takes about 45 minutes. Meta&apos;s checks can take from minutes to a few days, and you can leave and come back.
                    </DialogDescription>
                </DialogHeader>
                <p className="rounded-lg bg-tint/[0.04] px-3 py-2 text-xs leading-relaxed text-fg-2">
                    <span className="font-semibold text-fg">Have ready:</span> a phone number that isn&apos;t on WhatsApp, your Facebook login, your business details and a bank card.
                </p>
                <ol className="space-y-1">
                    {WA_GUIDE_STEPS.map((step) => (
                        <li key={step.id} className="flex items-start gap-2.5 py-1">
                            <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-success/10 text-[10.5px] font-semibold tabular-nums text-success">{step.order}</span>
                            <p className="min-w-0 flex-1 text-xs font-medium text-fg">
                                {step.title}
                                {step.optional && <span className="ml-1.5 font-normal text-fg-3">optional</span>}
                            </p>
                        </li>
                    ))}
                </ol>
                <DialogFooter className="gap-2 pt-1 sm:items-center sm:justify-between">
                    <button type="button" onClick={onSkip} className="py-1.5 text-left text-xs font-medium text-fg-3 hover:text-fg">
                        Skip for now. Reopen from Setup guide.
                    </button>
                    <button type="button" onClick={onStart} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-solid px-4 py-2 text-xs font-semibold text-white hover:bg-brand-solid-hover">
                        Start the guide
                        <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function Coach({
    stepId,
    status,
    failed,
    checking,
    onStep,
    onClose,
    onRefresh,
    onShow,
}: {
    stepId: WaGuideStepId;
    status: WaSetupStatus | null;
    failed: boolean;
    checking: boolean;
    onStep: (id: WaGuideStepId) => void;
    onClose: () => void;
    onRefresh: () => void;
    onShow: (place: WaGuidePlace) => void;
}) {
    const { openCopilot, isOpen: aiOpen } = useAiCopilot();
    const step = getWaGuideStep(stepId);
    const index = WA_GUIDE_STEPS.indexOf(step);
    const done = status ? step.done(status) : false;
    const waitingOn = status && !done ? (step.waiting?.(status) ?? null) : null;
    const problem = status ? (step.problem?.(status) ?? null) : null;
    const next = status && (done || waitingOn) ? nextWaStep(status, step.id) : null;
    const total = WA_REQUIRED_STEPS.length;
    const count = status ? countDoneWaSteps(status) : 0;

    const [task, setTask] = useState<number | null>(null);
    const [spotlight, setSpotlight] = useState(true);
    const [covered, setCovered] = useState(false);
    const [anchor, setAnchor] = useState<CoachAnchor | null>(null);
    const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
    const [canPress, setCanPress] = useState(false);
    // phones only: the card can be folded to its title so the screen behind is usable
    const [folded, setFolded] = useState(false);
    const panel = useRef<HTMLElement>(null);

    useEffect(() => setTask(null), [step.id]);

    const needs = status && !done ? (step.needs?.(status) ?? null) : null;
    // a number that needs attention is repaired, not connected again
    const repair = step.id === "connect" && Boolean(status && !status.connected && status.broken);
    const press = repair ? "wa-repair" : step.action.press;
    const place = (task !== null && step.tasks[task]?.place) || step.action.place;
    const names = place.target.join(" ");

    // step aside for any dialog (the Meta payment and verification windows) and for the help drawers
    useEffect(() => {
        // real dialogs only: an open picker or dropdown is not one
        const dialog = () => [...document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="dialog"][data-state="open"]:not([data-wa-guide-welcome])')].some((el) => !el.closest("[data-radix-popper-content-wrapper]"));
        const look = () => setCovered(document.body.hasAttribute("data-help-open") || dialog());
        look();
        const observer = new MutationObserver(look);
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state", "data-help-open"] });
        return () => observer.disconnect();
    }, []);

    // keep the light and the card on the thing being talked about, whichever page is open
    useEffect(() => {
        let last = "";
        const measure = () => {
            const el = findTarget(names.split(" "));
            const r = el?.getBoundingClientRect();
            const own = panel.current?.getBoundingClientRect();
            const at = r && own ? computeCoachAnchor(r, { width: own.width || 360, height: own.height || 420 }, { width: window.innerWidth, height: window.innerHeight }) : null;
            const button = press ? findTarget([press]) : null;
            setCanPress(button instanceof HTMLButtonElement && !button.disabled);
            const key = `${r ? [r.left, r.top, r.width, r.height].map(Math.round).join() : ""}|${at ? [at.left, at.top].map(Math.round).join() : ""}`;
            if (key === last) return;
            last = key;
            setRect(r ? { x: r.left - 6, y: r.top - 6, w: r.width + 12, h: r.height + 12 } : null);
            setAnchor(at);
        };
        measure();
        const timer = window.setInterval(measure, 200);
        window.addEventListener("scroll", measure, true);
        window.addEventListener("resize", measure);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener("scroll", measure, true);
            window.removeEventListener("resize", measure);
        };
    }, [names, press, covered]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && !covered && !e.defaultPrevented && !(e.target as Element).closest?.("input, textarea, select, [role='listbox']") && onClose();
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [covered, onClose]);

    if (covered) return null;

    const pressing = Boolean(press && canPress && !done);
    const act = () => {
        // the click has to happen right now, inside this one, or the browser blocks Meta's pop-up
        if (pressing) findTarget([press!])?.click();
        else {
            setTask(null);
            setFolded(true);
            onShow(step.action.place);
        }
    };
    const askAi = () => {
        onClose();
        openCopilot();
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("scalepods:ai-prefill", { detail: { prompt: step.aiPrompt } })), 80);
    };
    const articles = step.articles.map((slug) => WHATSAPP_HELP_ARTICLES.find((a) => a.slug === slug)).filter((a): a is (typeof WHATSAPP_HELP_ARTICLES)[number] => Boolean(a));
    const iconButton = "inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-tint/[0.06] hover:text-fg";
    const smallButton = "inline-flex h-8 items-center gap-1 rounded-lg border border-tint/[0.08] bg-tint/[0.04] px-2.5 text-xs font-medium text-fg hover:bg-tint/[0.08] disabled:cursor-not-allowed disabled:opacity-40";

    return (
        <>
            {spotlight && !aiOpen && rect && (
                <svg className="pointer-events-none fixed inset-0 z-[25] h-full w-full" aria-hidden="true">
                    <defs>
                        <mask id="wa-guide-light">
                            <rect width="100%" height="100%" fill="white" />
                            <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={12} fill="black" />
                        </mask>
                    </defs>
                    <rect width="100%" height="100%" fill="rgba(3, 5, 10, 0.5)" mask="url(#wa-guide-light)" />
                    <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={12} fill="none" stroke={done ? "#34D399" : "#10B981"} strokeWidth={2} />
                </svg>
            )}
            <aside
                ref={panel}
                data-guide-allow
                aria-label="WhatsApp setup guide"
                style={anchor ? { left: anchor.left, top: anchor.top, right: "auto", bottom: "auto" } : undefined}
                className="fixed inset-x-0 bottom-0 z-[35] flex max-h-[60dvh] flex-col overflow-hidden rounded-t-2xl border border-line bg-surface pb-[env(safe-area-inset-bottom)] text-fg shadow-xl sm:inset-x-auto sm:bottom-5 sm:right-5 sm:max-h-[min(80vh,620px)] sm:w-[360px] sm:rounded-2xl sm:pb-0"
            >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-tint/[0.08] px-4 py-2.5">
                    <div className="min-w-0">
                        <h2 className="text-xs font-semibold text-fg">WhatsApp setup guide</h2>
                        <p className="text-[11px] text-fg-3">
                            Step {step.order} of {WA_GUIDE_STEPS.length} · your part ~{step.minutes} min
                        </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                        <button type="button" onClick={() => setSpotlight((v) => !v)} aria-pressed={spotlight} title={spotlight ? "Spotlight is on" : "Spotlight is off"} aria-label="Spotlight" className={spotlight ? `${iconButton} bg-brand/10 text-brand` : iconButton}>
                            <Scan size={14} />
                        </button>
                        <button type="button" onClick={onRefresh} disabled={checking} title="Check my progress" aria-label="Check my progress" className={iconButton}>
                            <RefreshCw size={14} className={checking ? "animate-spin" : ""} />
                        </button>
                        <button type="button" onClick={() => setFolded((v) => !v)} aria-expanded={!folded} title={folded ? "Open the guide" : "Fold the guide"} aria-label={folded ? "Open the guide" : "Fold the guide"} className={`${iconButton} sm:hidden`}>
                            {folded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>
                        <button type="button" onClick={onClose} title="Close. Reopen from Setup guide at the top." aria-label="Close setup guide" className={iconButton}>
                            <X size={14} />
                        </button>
                    </div>
                </div>
                <div className={`shrink-0 items-center gap-1 px-4 pt-2 ${folded ? "hidden sm:flex" : "flex"}`} role="list" aria-label="Setup steps">
                    {WA_GUIDE_STEPS.map((s) => (
                        <button key={s.id} type="button" role="listitem" onClick={() => onStep(s.id)} title={`${s.order}. ${s.title}`} aria-label={`Step ${s.order}: ${s.title}${status && s.done(status) ? ", done" : ""}`} aria-current={s.id === step.id ? "step" : undefined} className="flex-1 py-1.5">
                            <span className={`block h-1.5 rounded-full ${s.id === step.id ? "bg-brand" : status && s.done(status) ? "bg-success" : "bg-tint/[0.12]"}`} />
                        </button>
                    ))}
                </div>

                <div className={`min-h-0 flex-1 space-y-3 overflow-y-auto p-4 ${folded ? "hidden sm:block" : ""}`}>
                    <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                            {done ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-success/15 px-1.5 py-0.5 text-[10.5px] font-medium text-success">
                                    <CheckCircle2 size={11} /> Done
                                </span>
                            ) : waitingOn ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-warning/15 px-1.5 py-0.5 text-[10.5px] font-medium text-warning">
                                    <Clock size={11} /> Waiting on Meta
                                </span>
                            ) : null}
                            {step.optional && !done && <span className="rounded-md bg-tint/[0.08] px-1.5 py-0.5 text-[10.5px] font-medium text-fg-3">Optional</span>}
                        </div>
                        <h3 className="mt-1 text-sm font-semibold leading-snug text-fg">
                            {step.order}. {step.title}
                        </h3>
                        <p className="mt-0.5 text-xs leading-relaxed text-fg-3">{step.subtitle}</p>
                        {step.waitText && !done && (
                            <p className="mt-1 flex items-center gap-1 text-[11.5px] text-fg-3">
                                <Clock size={11} className="shrink-0" /> {waitingOn ?? "Meta's review:"} {step.waitText}.
                            </p>
                        )}
                    </div>

                    {needs && <p className="rounded-lg bg-warning/15 px-3 py-2 text-xs text-warning">{needs}</p>}
                    {failed && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">Couldn&apos;t check your progress. Press the refresh button to try again.</p>}
                    {problem && (
                        <p className="flex items-start gap-1.5 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
                            <TriangleAlert size={13} className="mt-px shrink-0" /> {problem}
                        </p>
                    )}

                    {step.ready && !done && (
                        <div className="rounded-lg bg-tint/[0.04] px-3 py-2">
                            <p className="text-[11.5px] font-semibold text-fg">Before you start</p>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11.5px] leading-relaxed text-fg-2">
                                {step.ready.map((r) => (
                                    <li key={r}>{r}</li>
                                ))}
                            </ul>
                        </div>
                    )}

                    <ol className="space-y-2" aria-label="What to do">
                        {step.tasks.map((t, i) => (
                            <li key={t.text} className="flex items-start gap-2.5">
                                <span className={`mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold tabular-nums ${task === i ? "bg-brand-solid text-white" : "bg-tint/[0.07] text-fg-2"}`}>{i + 1}</span>
                                <div className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-fg">
                                    {t.text}
                                    {t.place && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setTask(i);
                                                setFolded(true);
                                                onShow(t.place!);
                                            }}
                                            className="ml-1.5 inline-flex items-center gap-0.5 whitespace-nowrap text-[11.5px] font-medium text-brand hover:underline"
                                        >
                                            Show me <ArrowRight size={11} />
                                        </button>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ol>

                    <p className="rounded-lg bg-brand/10 px-3 py-2 text-xs leading-relaxed text-brand">
                        <span className="font-semibold">Tip: </span>
                        {step.tip}
                    </p>

                    <button type="button" onClick={act} className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-solid px-3 text-xs font-semibold text-white hover:bg-brand-solid-hover">
                        {repair ? (pressing ? "Repair the number" : "Go to Repair") : pressing ? step.action.pressLabel : step.action.label}
                        {pressing ? <ExternalLink size={13} /> : <ArrowRight size={13} />}
                    </button>
                    {next && (
                        <button type="button" onClick={() => onStep(next.id)} className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-success px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">
                            Next: {next.title} <ArrowRight size={13} className="shrink-0" />
                        </button>
                    )}
                    {status && count >= total && <p className="rounded-lg bg-success/10 px-3 py-2 text-xs font-medium text-success">You&apos;re live. Your campaign is set up.</p>}

                    <div className="space-y-1 border-t border-line pt-2">
                        {articles.map((a) => (
                            <a key={a.slug} href={`/help/${a.slug}`} target="_blank" rel="noopener noreferrer" className="flex items-start gap-1.5 py-0.5 text-[11.5px] text-fg-2 hover:text-fg hover:underline">
                                <BookOpen size={12} className="mt-0.5 shrink-0 text-brand" /> {a.title}
                            </a>
                        ))}
                        {step.links?.map((l) => (
                            <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="flex items-start gap-1.5 py-0.5 text-[11.5px] text-fg-2 hover:text-fg hover:underline">
                                <ExternalLink size={12} className="mt-0.5 shrink-0 text-brand" /> {l.label}
                            </a>
                        ))}
                        <button type="button" onClick={askAi} className="flex items-center gap-1.5 py-0.5 text-[11.5px] text-fg-2 hover:text-fg hover:underline">
                            <AiMark className="h-3 w-3 text-success" /> Ask ScalePods AI
                        </button>
                    </div>
                </div>

                <div className={`shrink-0 items-center justify-between gap-2 border-t border-tint/[0.08] px-4 py-2.5 ${folded ? "hidden sm:flex" : "flex"}`}>
                    <button type="button" disabled={index === 0} onClick={() => onStep(WA_GUIDE_STEPS[index - 1].id)} className={smallButton}>
                        <ArrowLeft size={13} /> Prev
                    </button>
                    <span className="text-[11px] tabular-nums text-fg-3">
                        {count} of {total} needed done
                    </span>
                    {index < WA_GUIDE_STEPS.length - 1 ? (
                        <button type="button" onClick={() => onStep(WA_GUIDE_STEPS[index + 1].id)} className={smallButton}>
                            Next <ArrowRight size={13} />
                        </button>
                    ) : (
                        <button type="button" onClick={onClose} className={smallButton}>
                            Done <Check size={13} />
                        </button>
                    )}
                </div>
            </aside>
        </>
    );
}
