"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CalendarClock, Database, Info, LayoutTemplate, Maximize2, Minimize2, PanelRight, PenLine, Play, Save, Smartphone, TriangleAlert, UploadCloud, Workflow } from "lucide-react";
import { Badge, Button, Callout, Field, Input, Select, Tabs, cx, toast } from "@/components/saas/ui";
import { FlowCanvas, ToolButton, templateKey, type FlowSelection, type StepView } from "@/components/whatsapp/flow-canvas";
import { StepInspector } from "@/components/whatsapp/step-inspector";
import { CampaignRules } from "@/components/whatsapp/campaign-rules";
import { LeadsTab } from "@/components/whatsapp/campaign-leads";
import type { UploadedLeads } from "@/components/whatsapp/lead-upload";
import type { RawMetaComponent } from "@/lib/whatsapp/template-components";
import type { CampaignAi } from "@/lib/whatsapp/campaign-ai";
import { toast as sonnerToast } from "sonner";
import { confirmDialog } from "@/components/platform/dialogs";
import { useWaGuideShow } from "@/lib/whatsapp/guide/bus";
import { StepTimingEditor } from "@/components/whatsapp/step-timing";
import { campaignHours, extraFacts, firstSendText, hoursText, validHours } from "@/components/whatsapp/schedule-text";
import { CAMPAIGN_TIME, countryName, hoursFor, localTime, meet, type CampaignSchedule } from "@/lib/whatsapp/country-hours";
import { endMoment, localDate, momentText, stepHours, type StepTiming } from "@/lib/whatsapp/timing";
import type { CountryCount } from "@/components/whatsapp/country-hours";
import { rowSlots, trackedButtons, type Slot } from "@/lib/whatsapp/meta-template";
import { fillVariables } from "@/lib/whatsapp/template-rules";
import { OPTIONAL_BLANK, emptyChoice, encodeParamWithEmpty, parseParamWithEmpty, type LeadLike } from "@/lib/whatsapp/variables";
import { dataColumns, leadOutcome, stepCoverage, suggestColumn, type DataColumn } from "@/lib/whatsapp/campaign-data";
import { MAX_STEPS, insertStep, moveStep, placeText, removeStep } from "@/lib/whatsapp/flow";
import { type SendIf, type StepVersion } from "@/lib/whatsapp/step-options";
import { TestSend, VersionBar, FollowUpRule } from "@/components/whatsapp/step-extras";

/**
 * The WhatsApp campaign editor: the outreach as a flow of messages, one approved template a step, with
 * a panel for whatever is selected. Everything is driven by the leads' real data: each variable takes
 * any field or uploaded column, or a line the AI writes, and the page shows how many leads have it,
 * what each lead's message will say, and which leads would be skipped and why.
 */
export const ACCENT = "#10B981";
export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const DEFAULT_AI: CampaignAi = { source: "whatsapp", agent_id: null, file_ids: null, tone: "" };

export type EditorStep = { uid: string; template: string; language: string; params: string[]; delay_days: number; delay_hours: number; /** a second message to compare, on about half the leads */ variant_b?: StepVersion | null; /** who gets this follow-up */ send_if?: SendIf | null } & Omit<StepTiming, "delay_days" | "delay_hours">;
export type EditorDraft = {
    id?: string;
    status?: string;
    name: string;
    timezone: string;
    send_days: string[];
    send_window_start: string;
    send_window_end: string;
    stop_on_reply: boolean;
    connection_id?: string | null;
    steps: EditorStep[];
    ai: CampaignAi;
    /** each lead's local time, and hours by country */
    schedule: CampaignSchedule;
    hasProgress?: boolean;
    pausedForEdit?: boolean;
};
/** What the campaign list hands over: steps without the page's own ids, and maybe no AI choice yet. */
export type EditorInput = Omit<EditorDraft, "steps" | "ai" | "schedule"> & { steps: Omit<EditorStep, "uid">[]; ai?: CampaignAi; schedule?: CampaignSchedule };
export type EditorTemplate = { name: string; language: string; status: string; category?: string | null; body_text?: string | null; header_format?: string | null; components?: RawMetaComponent[] | null; parameter_format?: string | null; variable_bindings?: Record<string, string> | null; connection_id?: string | null };
export type NumberRow = { id: string; display_phone_number: string | null; phone_number_id: string; status: string; is_default?: boolean };
export type SampleLead = LeadLike & { id: string; phone_e164?: string | null; place?: { country: string | null; zones: string[] } };
export type Sample = { scope: "campaign" | "list" | "workspace" | "upload"; total: number; leads: SampleLead[]; labels: Record<string, string> };
type Tab = "flow" | "leads";

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json as T;
}

/** Whether a template has a website button whose clicks are counted. */
const hasCountedButton = (t: EditorTemplate | null) => trackedButtons(t?.components).length > 0;

let count = 0;
const uid = () => `step-${++count}`;
const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/** The values a template starts with: the column chosen in the template editor, else one its text points to. */
function firstParams(slots: Slot[], t: EditorTemplate | null | undefined, cols: DataColumn[], keep: (k: number) => string | null = () => null): { params: string[]; guessed: number[] } {
    const taken: string[] = [];
    const guessed: number[] = [];
    const params = slots.map((slot, k) => {
        const kept = keep(k);
        if (kept) return kept;
        const bound = t?.variable_bindings?.[slot.key];
        if (bound) {
            taken.push(bound);
            return encodeParamWithEmpty(`{{${bound}}}`, emptyChoice(bound, taken.map((x) => `{{${x}}}`)));
        }
        if (slot.optional) return OPTIONAL_BLANK;
        const body = slot.kind === "header" ? String(t?.components?.find((c) => String(c?.type).toUpperCase() === "HEADER")?.text ?? "") : String(t?.body_text ?? "");
        const hit = suggestColumn(slot, body, cols, taken);
        if (!hit) return "";
        taken.push(hit.key);
        guessed.push(k);
        return encodeParamWithEmpty(`{{${hit.key}}}`, emptyChoice(hit.key, taken.map((x) => `{{${x}}}`)));
    });
    return { params, guessed };
}

export function CampaignEditor({ draft, templates, onClose, onSaved, openUpload, initialList, embedded }: { draft: EditorInput; templates: EditorTemplate[]; onClose: () => void; onSaved: (id: string) => void; /** start on the upload */ openUpload?: boolean; /** a lead list to start with, like a follow-up list */ initialList?: string | null; /** inside an outreach: its leads are the campaign's, and it starts the campaign */ embedded?: { onAddLeads: () => void; onDirty?: (dirty: boolean) => void } }) {
    const [d, setD] = useState<EditorDraft>(() => ({ ...draft, ai: draft.ai ?? DEFAULT_AI, schedule: draft.schedule ?? CAMPAIGN_TIME, steps: draft.steps.map((s) => ({ ...s, uid: uid() })) }));
    const [dirty, setDirty] = useState(false);
    const onDirty = embedded?.onDirty;
    useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
    const [busy, setBusy] = useState<"" | "save" | "resume" | "add">("");
    const [tab, setTab] = useState<Tab>(openUpload ? "leads" : "flow");
    const [selected, setSelected] = useState<FlowSelection>(() => d.steps[0]?.uid ?? "start");
    const [numbers, setNumbers] = useState<NumberRow[]>([]);
    const [lists, setLists] = useState<{ id: string; name: string; member_count?: number }[]>([]);
    const [audience, setAudience] = useState<string>(draft.id && draft.hasProgress ? "campaign" : (initialList ?? "all"));
    // which of a step's two messages the panel is showing
    const [shownVersion, setShownVersion] = useState<"a" | "b">("a");
    const [sample, setSample] = useState<Sample | null>(null);
    const [sampleError, setSampleError] = useState<string | null>(null);
    const [uploading, setUploading] = useState(Boolean(openUpload));
    const [upload, setUpload] = useState<UploadedLeads | null>(null);
    const [uploadIn, setUploadIn] = useState(false);
    // the lead the panel shows, kept while going from step to step
    const [leadAt, setLeadAt] = useState(0);
    const [onlySkipped, setOnlySkipped] = useState(false);
    // what the workspace shows: the side panels, its half of a step, and whether the app's menus are away
    const [showTemplates, setShowTemplates] = useState(true);
    const [showPanel, setShowPanel] = useState(true);
    const [panelView, setPanelView] = useState<"message" | "preview">("message");
    const [focused, setFocused] = useState(false);
    useEffect(() => {
        if (!focused || tab !== "flow") return;
        document.body.setAttribute("data-editor-focus", "");
        const leave = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !e.defaultPrevented && !(e.target as Element).closest?.("input, textarea, [role='dialog'], [role='listbox']")) setFocused(false);
        };
        window.addEventListener("keydown", leave);
        return () => {
            document.body.removeAttribute("data-editor-focus");
            window.removeEventListener("keydown", leave);
        };
    }, [focused, tab]);
    const panel = useRef<HTMLDivElement>(null);
    // the setup guide opens the part of the editor it is explaining
    useWaGuideShow(({ editor, editorView }) => {
        if (editorView) {
            setTab("flow");
            setPanelView(editorView);
            setSelected((now) => (now === "start" || now === "rules" ? (d.steps[0]?.uid ?? now) : now));
            setShowPanel(true);
        }
        if (!editor) return;
        setTab(editor.tab);
        if (editor.view) setPanelView(editor.view);
        if (!editor.select) return;
        setSelected(editor.select === "step" ? (d.steps[0]?.uid ?? "start") : editor.select);
        setShowPanel(true);
    });
    // columns the page picked by itself, which may change when other data comes in
    const guessed = useRef(new Set<string>());
    const locked = d.status === "active";

    // counts changes, so one made while a save is running still shows as unsaved
    const edits = useRef(0);
    const changed = () => {
        edits.current++;
        setDirty(true);
    };
    // the name is saved on its own while the campaign runs, since the rest is locked then
    const savedName = useRef(draft.name);
    const renameRunning = async () => {
        const name = d.name.trim();
        if (!locked || !d.id || !name || name === savedName.current) return;
        try {
            await api(`/api/whatsapp/campaigns/${d.id}`, { method: "PATCH", body: JSON.stringify({ name }) });
            savedName.current = name;
            setDirty(false);
            toast("Name saved");
            onSaved(d.id);
        } catch (e: any) {
            toast("Couldn't save the name", { description: e.message, tone: "error" });
        }
    };
    const set = (p: Partial<EditorDraft>) => {
        setD((x) => ({ ...x, ...p }));
        changed();
    };
    const setSteps = (f: (steps: EditorStep[]) => EditorStep[]) => {
        setD((x) => ({ ...x, steps: f(x.steps) }));
        changed();
    };

    useEffect(() => {
        api<{ connections: NumberRow[] }>("/api/integrations/whatsapp")
            .then((o) => setNumbers(o.connections.filter((c) => c.status === "active")))
            .catch(() => setNumbers([]));
        fetch("/api/email/lead-lists", { cache: "no-store" })
            .then((r) => r.json())
            .then((j) => setLists(Array.isArray(j?.lists) ? j.lists : []))
            .catch(() => setLists([]));
    }, []);
    useEffect(() => {
        if (!dirty) return;
        const warn = (e: BeforeUnloadEvent) => e.preventDefault();
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [dirty]);

    const latest = useRef(0);
    const loadSample = useCallback(() => {
        const run = ++latest.current;
        setSampleError(null);
        const q = audience === "campaign" && d.id ? `?campaign_id=${encodeURIComponent(d.id)}` : audience !== "all" && audience !== "campaign" ? `?list_id=${encodeURIComponent(audience)}` : "";
        const load =
            audience === "upload" && upload
                ? api<Sample>("/api/whatsapp/campaigns/sample-leads", { method: "POST", body: JSON.stringify({ lead_ids: upload.ids.slice(0, 200) }) }).then((s) => ({ ...s, total: upload.ids.length }))
                : api<Sample>(`/api/whatsapp/campaigns/sample-leads${q}`);
        // a slow answer for an earlier choice must not replace the current one
        load.then((s) => run === latest.current && setSample(s)).catch((e: Error) => run === latest.current && setSampleError(e.message));
    }, [audience, d.id, upload]);
    useEffect(() => loadSample(), [loadSample]);
    useEffect(() => setLeadAt(0), [audience, upload]);

    const leads = useMemo(() => sample?.leads ?? [], [sample]);
    const cols = useMemo(() => dataColumns(leads, sample?.labels ?? {}), [leads, sample?.labels]);
    const sendingId = d.connection_id || numbers.find((n) => n.is_default)?.id || numbers[0]?.id || null;
    // templates live on one number's account, so the campaign only offers its number's templates
    const usable = useMemo(
        () => templates.filter((t) => t.status !== "REJECTED" && t.status !== "DISABLED" && String(t.category || "").toUpperCase() !== "AUTHENTICATION" && (!numbers.length || !t.connection_id || t.connection_id === sendingId)),
        [templates, numbers.length, sendingId],
    );
    const find = useCallback(
        (s: { template: string; language: string }) => (s.template ? (usable.find((t) => templateKey(t) === templateKey({ name: s.template, language: s.language })) ?? templates.find((t) => templateKey(t) === templateKey({ name: s.template, language: s.language })) ?? null) : null),
        [usable, templates],
    );

    // new data: variables still to choose, and ones the page guessed that this data can't fill, are matched again
    const stepsNow = useRef(d.steps);
    stepsNow.current = d.steps;
    useEffect(() => {
        if (locked || !cols.some((c) => c.filled)) return;
        const next = stepsNow.current.map((s) => {
            const t = find(s);
            const slots = rowSlots(t);
            if (!t || slots.length !== s.params.length) return s; // the next effect fits them first
            const stale = (k: number) => {
                if (!s.params[k]) return true;
                const key = /^\{\{\s*([^{}]+?)\s*\}\}/.exec(s.params[k])?.[1];
                return guessed.current.has(`${s.uid}:${k}`) && !cols.some((c) => c.key === key && c.filled);
            };
            const out = firstParams(slots, t, cols, (k) => (stale(k) ? null : s.params[k]));
            const params = out.params.map((p, k) => p || s.params[k]);
            if (params.every((p, k) => p === s.params[k])) return s;
            out.guessed.forEach((k) => guessed.current.add(`${s.uid}:${k}`));
            return { ...s, params };
        });
        if (next.some((s, i) => s !== stepsNow.current[i])) setSteps(() => next);
    }, [cols, find, locked]);

    // a template changed since the campaign was saved has other variables than the step has values
    useEffect(() => {
        if (locked) return;
        const next = stepsNow.current.map((s) => {
            const t = find(s);
            const slots = rowSlots(t);
            if (!t || !(t.body_text || t.components?.length) || slots.length === s.params.length) return s;
            return { ...s, params: slots.map((slot, k) => s.params[k] || (slot.optional ? OPTIONAL_BLANK : "")) };
        });
        if (next.some((s, i) => s !== stepsNow.current[i])) setSteps(() => next);
    }, [find, locked]);

    const index = Math.max(0, d.steps.findIndex((s) => s.uid === selected));
    const step = d.steps[index];
    // the panel works on whichever of the step's two messages is picked
    const second = step?.variant_b ?? null;
    const version: "a" | "b" = second && shownVersion === "b" ? "b" : "a";
    const shownStep = useMemo(() => (step && version === "b" ? { ...step, ...second! } : step), [step, second, version]);
    useEffect(() => setShownVersion("a"), [selected]);
    const tpl = shownStep ? find(shownStep) : null;
    const slots = useMemo(() => rowSlots(tpl), [tpl]);
    /** changes the shown message of a step */
    const editShown = (uidOf: string, change: (m: EditorStep) => EditorStep) =>
        setSteps((steps) =>
            steps.map((s) => {
                if (s.uid !== uidOf) return s;
                if (version !== "b" || !s.variant_b) return change(s);
                const next = change({ ...s, ...s.variant_b });
                return { ...s, variant_b: { template: next.template, language: next.language, params: next.params } };
            }),
        );
    const startTest = () => {
        if (!step) return;
        setSteps((steps) => steps.map((s) => (s.uid === step.uid ? { ...s, variant_b: { template: s.template, language: s.language, params: [...s.params] } } : s)));
        setShownVersion("b");
    };
    const stopTest = () => {
        if (!step) return;
        setSteps((steps) => steps.map((s) => (s.uid === step.uid ? { ...s, variant_b: null } : s)));
        setShownVersion("a");
    };

    const withTemplate = (s: EditorStep, key: string): EditorStep => {
        const t = usable.find((x) => templateKey(x) === key);
        if (!t) return s;
        const next = rowSlots(t);
        // values carry over to the same template in another language, and to variables of the same name
        const before = rowSlots(find(s));
        const { params, guessed: at } = firstParams(next, t, cols, (k) => {
            if (s.template === t.name) return s.params[k] || null;
            const named = next[k].name && !/^\d+$/.test(next[k].name!);
            return (named && s.params[before.findIndex((b) => b.key === next[k].key)]) || null;
        });
        for (const g of [...guessed.current]) if (g.startsWith(`${s.uid}:`)) guessed.current.delete(g);
        at.forEach((k) => guessed.current.add(`${s.uid}:${k}`));
        return { ...s, template: t.name, language: t.language || "en", params };
    };
    const choose = (s: FlowSelection) => {
        setSelected(s);
        setShowPanel(true);
        // on a phone the panel is under the flow
        if (window.matchMedia("(max-width: 1023px)").matches) setTimeout(() => panel.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    };
    // leads remember their place by step number, so a new order changes what is next for them
    const reorderOk = useRef(false);
    const mayReorder = async (title = "Change the order?", confirmLabel = "Change it") => {
        if (!d.hasProgress || d.status === "draft" || reorderOk.current) return true;
        reorderOk.current = await confirmDialog({ title, description: "Leads already in this campaign go on from the step number they've reached. Some could miss a message or get one twice.", confirmLabel, cancelLabel: "Keep it as it is" });
        return reorderOk.current;
    };
    const add = async (at: number, key: string) => {
        if (d.steps.length >= MAX_STEPS) return toast(`Up to ${MAX_STEPS} steps`, { tone: "error" });
        // an empty step waiting for a template takes it, instead of a second one appearing
        const empty = key ? d.steps.findIndex((s) => !s.template) : -1;
        if (key && empty >= 0 && d.steps.length === 1) {
            setSteps((steps) => steps.map((s, i) => (i === empty ? withTemplate(s, key) : s)));
            return choose(d.steps[empty].uid);
        }
        if (at < d.steps.length && !(await mayReorder("Add a message in between?", "Add it"))) return;
        const id = uid();
        const blank: EditorStep = { uid: id, template: "", language: "en", params: [], delay_days: 0, delay_hours: 0 };
        const message = key ? withTemplate(blank, key) : blank;
        setSteps((steps) => insertStep(steps, at, { ...message, uid: id } as EditorStep));
        choose(id);
    };
    const move = async (from: number, to: number) => {
        if (!(await mayReorder())) return false;
        setSteps((steps) => {
            // the step keeps its identity when it moves, so it stays selected and open
            const ids = steps.map((s) => s.uid);
            ids.splice(to, 0, ...ids.splice(from, 1));
            return moveStep(steps, from, to).map((s, i) => ({ ...s, uid: ids[i] }));
        });
        return true;
    };
    const remove = async (at: number) => {
        const gone = d.steps[at];
        const after = d.steps[at + 1];
        if (after && !(await mayReorder(`Remove step ${at + 1}?`, "Remove it"))) return;
        if (gone.uid === selected) setSelected(after?.uid ?? d.steps[at - 1]?.uid ?? "start");
        setSteps((steps) => removeStep(steps, at));
        if (!gone.template) return;
        sonnerToast(`Step ${at + 1} removed`, {
            duration: 7000,
            action: {
                label: "Undo",
                onClick: () => {
                    setSteps((steps) => {
                        if (steps.length >= MAX_STEPS || steps.some((s) => s.uid === gone.uid)) return steps;
                        const next = [...steps];
                        next.splice(Math.min(at, next.length), 0, gone);
                        // the one that became the first message gets its own timing back
                        return next.map((s, i) => (at === 0 && i === 1 && after && s.uid === after.uid ? { ...after, template: s.template, language: s.language, params: s.params } : s));
                    });
                    setSelected(gone.uid);
                },
            },
        });
    };
    const duplicate = async (at: number) => {
        if (at < d.steps.length - 1 && !(await mayReorder("Add a message in between?", "Add it"))) return;
        const id = uid();
        setSteps((steps) => insertStep(steps, at + 1, { ...steps[at], uid: id } as EditorStep));
        choose(id);
    };

    const problemOf = useCallback(
        (s: EditorStep): string | null => {
            if (!s.template) return "Choose a template";
            if (templates.length && !usable.some((t) => templateKey(t) === templateKey({ name: s.template, language: s.language }))) return ["REJECTED", "DISABLED"].includes(find(s)?.status ?? "") ? "Meta turned this template down, choose another" : "This template isn't on the chosen number";
            const fillProblem = (message: { template: string; language: string; params: string[] }) => {
                const names = rowSlots(find(message));
                if (find(message)?.body_text && names.length !== message.params.length) return "The template's variables changed, choose it again";
                for (const [k, p] of message.params.entries()) {
                    const what = names[k]?.label ?? `{{${k + 1}}}`;
                    if (!p || !String(p).trim()) return `Choose what fills ${what}`;
                    const { source, onEmpty } = parseParamWithEmpty(p);
                    if (source.kind === "ai" && !source.instruction.trim() && !source.example?.trim()) return `Tell the AI what to write for ${what}`;
                    if (onEmpty.mode === "default" && !onEmpty.value.trim()) return `Type the other text for ${what}`;
                }
                return null;
            };
            const first = fillProblem(s);
            if (first) return first;
            const b = s.variant_b;
            if (!b) return null;
            if (!b.template) return "Choose a template for version B";
            if (b.template === s.template && b.language === s.language && JSON.stringify(b.params) === JSON.stringify(s.params)) return "Version B is the same as version A, so change it or remove the test";
            const other = fillProblem(b);
            return other ? `Version B: ${other.charAt(0).toLowerCase()}${other.slice(1)}` : null;
        },
        [find, templates.length, usable],
    );
    /** what is wrong with when a later step goes out */
    const timingProblem = useCallback(
        (at: number): string | null => {
            const s = d.steps[at];
            if (!at || !s) return null;
            if (s.schedule_mode === "window") {
                const own = stepHours(s);
                if (!s.allowed_days?.length) return "Pick at least one day";
                if (!own || !validHours(own)) return "Pick two different times";
                const hours = campaignHours(d);
                return validHours(hours) && !meet(hours, own) ? "These days and hours are outside the campaign's sending hours" : null;
            }
            if (s.schedule_mode !== "exact") return null;
            if (!s.exact_send_at) return "Pick a date and time";
            const t = Date.parse(s.exact_send_at);
            // leads already on their way may be past it
            if (!d.hasProgress && t < Date.now()) return "This date has passed";
            if (d.schedule.end_date && t >= endMoment(d.schedule.end_date, d.timezone, campaignHours(d)).getTime()) return "This date is after the campaign's last day";
            if (d.schedule.start_date && localDate(d.timezone, new Date(t)) < d.schedule.start_date) return "This date is before the campaign's first day";
            const before = d.steps.slice(1, at).findIndex((x) => x.schedule_mode === "exact" && x.exact_send_at && Date.parse(x.exact_send_at) >= t);
            return before >= 0 ? `This date is before step ${before + 2}'s` : null;
        },
        [d],
    );
    const problems = useMemo(() => {
        const out: string[] = [];
        if (!d.name.trim()) out.push("Give the campaign a name.");
        d.steps.forEach((s, i) => {
            const p = problemOf(s) ?? timingProblem(i);
            if (p) out.push(`Step ${i + 1}: ${p.charAt(0).toLowerCase()}${p.slice(1)}.`);
        });
        if (!d.send_days.length) out.push("Pick at least one sending day.");
        if (d.send_window_start === d.send_window_end) out.push("Pick two different times for the sending hours.");
        const { start_date, end_date } = d.schedule;
        if (start_date && end_date && end_date < start_date) out.push("The last day is before the first day.");
        else if (end_date && !d.hasProgress && Date.now() >= endMoment(end_date, d.timezone, campaignHours(d)).getTime()) out.push("The last day has passed. Pick a later one.");
        if (d.schedule.lead_time)
            for (const [iso, h] of Object.entries(d.schedule.countries)) if (!validHours(h)) out.push(`Hours for ${countryName(iso)}: pick a day and two different times.`);
        return out;
    }, [d, problemOf, timingProblem]);

    /** where the leads being looked at are, most first */
    const countries = useMemo<CountryCount[]>(() => {
        const n = new Map<string | null, number>();
        for (const l of leads) n.set(l.place?.country ?? null, (n.get(l.place?.country ?? null) ?? 0) + 1);
        return [...n].map(([country, count]) => ({ country, count })).sort((a, b) => b.count - a.count);
    }, [leads]);
    /** "10 AM to 7 PM, Mon to Fri in India, where it's 15:20 now": the same rule the sender uses */
    const whenFor = (lead: SampleLead): string | null => {
        if (index > 0 && step?.schedule_mode === "exact") return step.exact_send_at ? `Goes out ${momentText(step.exact_send_at, d.timezone)}` : null;
        const own = index > 0 && step ? stepHours(step) : null;
        if (own) return `Goes out ${hoursText(own)}${d.schedule.lead_time ? ", their time" : ""}`;
        if (!d.schedule.lead_time || !lead.place) return null;
        const { country, zones } = lead.place;
        const now = zones[0] ? localTime(zones[0], new Date()) : null;
        return `Goes out ${hoursText(hoursFor(d.schedule, d, country))}${country && now ? ` in ${countryName(country)}, where it's ${now.time} now` : `, ${d.timezone} time`}`;
    };

    const coverages = useMemo(() => d.steps.map((s) => stepCoverage(s.params, leads)), [d.steps, leads]);
    const shownCoverage = useMemo(() => stepCoverage(shownStep?.params ?? [], leads), [shownStep, leads]);
    const views = useMemo<StepView[]>(
        () =>
            d.steps.map((s, i) => {
                const t = find(s);
                const names = rowSlots(t);
                const first = leads.find((l) => leadOutcome(s.params, l).sends) ?? leads[0];
                const cells = first ? leadOutcome(s.params, first).cells : [];
                const text = fillVariables(String(t?.body_text ?? ""), names.filter((n) => n.kind === "body").map((_, k) => cells[k]?.value || (cells[k]?.state === "ai" ? "AI line" : undefined)));
                return { sends: coverages[i].sends, skips: coverages[i].skipped, total: leads.length, text: text.replace(/[*_~]/g, "").replace(/\s+/g, " ").trim(), problem: problemOf(s) ?? timingProblem(i) };
            }),
        [d.steps, leads, find, coverages, problemOf, timingProblem],
    );

    const enrol = async (campaignId: string, ids: string[]) => {
        const sum = { added: 0, no_whatsapp_number: 0, opted_out: 0, already_in: 0, same_number: 0, already_replied: 0 };
        for (let i = 0; i < ids.length; i += 5000) {
            const out = await api<typeof sum>(`/api/whatsapp/campaigns/${campaignId}/leads`, { method: "POST", body: JSON.stringify({ lead_ids: ids.slice(i, i + 5000) }) });
            for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += out[k] ?? 0;
        }
        return sum;
    };
    const told = (out: { added: number; no_whatsapp_number: number; opted_out: number; already_in: number; same_number?: number; already_replied?: number }) => {
        const skipped = [
            out.no_whatsapp_number ? `${out.no_whatsapp_number} without a WhatsApp number` : "",
            out.opted_out ? `${out.opted_out} opted out` : "",
            out.already_in ? `${out.already_in} already in` : "",
            out.same_number ? `${out.same_number} with a number that's already in` : "",
        ].filter(Boolean);
        const warn = out.already_replied ? `${out.already_replied} of those added replied to you before: check you want to message them again.` : "";
        toast(`${plural(out.added, "lead")} added`, { description: [skipped.length ? `Left out: ${skipped.join(", ")}.` : "", warn].filter(Boolean).join(" ") || undefined });
    };

    const save = async (andResume = false) => {
        if (problems.length) {
            const bad = d.steps.find((s, i) => problemOf(s) ?? timingProblem(i));
            if (bad && d.name.trim()) (setTab("flow"), setPanelView("message"), choose(bad.uid));
            return toast("Fix this first", { description: problems[0], tone: "error" });
        }
        setBusy(andResume ? "resume" : "save");
        const at = edits.current;
        try {
            const { id, status: _st, hasProgress: _hp, pausedForEdit: _pe, steps, ...rest } = d;
            const body = { ...rest, steps: steps.map(({ uid: _uid, ...s }) => s) };
            const out = await api<{ campaign?: { id: string } }>(id ? `/api/whatsapp/campaigns/${id}` : "/api/whatsapp/campaigns", { method: id ? "PATCH" : "POST", body: JSON.stringify(body) });
            const savedId = id || out.campaign?.id || "";
            if (edits.current === at) setDirty(false);
            if (!id && savedId) setD((x) => ({ ...x, id: savedId, status: "draft" }));
            if (andResume && id) {
                const failed = await api(`/api/whatsapp/campaigns/${id}`, { method: "PATCH", body: JSON.stringify({ status: "active" }) }).then(
                    () => null,
                    (e: Error) => e,
                );
                if (failed) toast("Saved, but it couldn't resume", { description: failed.message, tone: "error" });
                else {
                    setD((x) => ({ ...x, status: "active" }));
                    toast("Saved and resumed", { description: "Changed steps apply to leads who haven't reached them yet." });
                }
            } else if (!id && savedId && upload && !uploadIn) {
                const added = await enrol(savedId, upload.ids).catch((e: Error) => e);
                if (added instanceof Error) toast("Campaign created, but its leads weren't added", { description: `${added.message} Add them on the Leads tab.`, tone: "error" });
                else {
                    toast("Campaign created", { description: `${plural(added.added, "lead")} from your upload ${added.added === 1 ? "is" : "are"} in it. Nothing sends until you start it.` });
                    setUploadIn(true);
                    setD((x) => ({ ...x, hasProgress: added.added > 0 }));
                    if (added.added) setAudience("campaign");
                }
            } else toast(id ? "Campaign saved" : "Campaign created", { description: id ? undefined : "Next: add the leads on the Leads tab, then start it." });
            onSaved(savedId);
        } catch (e: any) {
            toast("Couldn't save", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };

    const addLeads = async () => {
        if (!d.id) return toast("Save the campaign first", { tone: "error" });
        setBusy("add");
        try {
            const mine = audience === "upload" && upload;
            const out: Awaited<ReturnType<typeof enrol>> & { more?: boolean } = mine
                ? await enrol(d.id, upload.ids)
                : await api(`/api/whatsapp/campaigns/${d.id}/leads`, { method: "POST", body: JSON.stringify(audience === "all" ? { all: true } : { list_id: audience }) });
            told(out);
            if (mine) setUploadIn(true);
            setD((x) => ({ ...x, hasProgress: x.hasProgress || out.added > 0 }));
            if (out.more) toast("There are more to add", { description: "Press Add again for the next ones." });
            else setAudience("campaign");
            onSaved(d.id);
        } catch (e: any) {
            toast("Couldn't add leads", { description: e.message, tone: "error" });
        } finally {
            setBusy("");
        }
    };

    const onUploaded = async (out: UploadedLeads) => {
        if (out.blocked) toast(`${plural(out.blocked, "lead")} left out`, { description: "They opted out before." });
        if (!out.ids.length) return out.blocked ? undefined : toast("No leads were saved from this file", { tone: "error" });
        setUploading(false);
        // a second file joins the first one, until they are in the campaign
        const all: UploadedLeads = upload && !uploadIn ? { ...out, ids: [...new Set([...upload.ids, ...out.ids])], name: upload.name === out.name ? out.name : `${upload.name} + ${out.name}` } : out;
        setUpload(all);
        setUploadIn(false);
        if (!d.id) changed();
        if (d.id && d.status !== "completed") {
            try {
                told(await enrol(d.id, all.ids));
                setUploadIn(true);
                setD((x) => ({ ...x, hasProgress: true }));
                onSaved(d.id);
            } catch (e: any) {
                toast("The leads are saved, but not in the campaign yet", { description: e.message, tone: "error" });
            }
        } else toast(`${plural(out.ids.length, "lead")} ready`, { description: "Their columns can now fill your variables." });
        // look at what was just uploaded, wherever it went
        setAudience("upload");
        setTab("flow");
    };

    const openUploader = () => {
        if (embedded) return embedded.onAddLeads();
        setTab("leads");
        setUploading(true);
    };
    const statusTone = d.status === "active" ? "green" : d.status === "paused" ? "amber" : "slate";
    const audienceOptions = [
        ...(d.id && d.hasProgress ? [{ value: "campaign", label: "Leads in this campaign" }] : []),
        ...(upload ? [{ value: "upload", label: `Your upload: ${upload.name}`, hint: plural(upload.ids.length, "lead") }] : []),
        { value: "all", label: "Every lead with a WhatsApp number" },
        ...lists.map((l) => ({ value: l.id, label: `List: ${l.name}`, hint: typeof l.member_count === "number" ? `${l.member_count} leads` : undefined })),
    ];
    const inCampaign = audience === "campaign" || (audience === "upload" && uploadIn);
    const startDetail = inCampaign ? "In this campaign" : audience === "upload" && !d.id ? "Your upload, added when you create it" : d.id ? "Not added yet" : (audienceOptions.find((o) => o.value === audience)?.label ?? "");

    return (
        // The flow view fills the screen on a wide display, so the page stays put and each column scrolls by itself
        <div className={cx("space-y-2", tab === "flow" ? cx("lg:-my-3 lg:flex lg:flex-col lg:[&>*]:shrink-0", focused ? "lg:h-[calc(100dvh-24px)]" : embedded ? "lg:h-[calc(100dvh-140px)]" : "lg:h-[calc(100dvh-80px)]") : "pb-12")}>
            {/* header */}
            <div className="flex flex-col gap-2 border-b border-tint/[0.08] pb-2 md:flex-row md:items-center md:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Button variant="ghost" size="sm" icon={ArrowLeft} data-guide="wa-editor-back" onClick={async () => {
                            if (!dirty || (await confirmDialog({ title: "Leave without saving?", description: "Your changes to this campaign will be lost.", confirmLabel: "Leave", cancelLabel: "Keep editing", danger: true }))) onClose();
                        }} aria-label={embedded ? "Back to the outreach" : "Back to campaigns"}>
                        <span className="hidden sm:inline">{embedded ? "Outreach" : "Campaigns"}</span>
                    </Button>
                    <div className="min-w-0 flex-1" data-guide="wa-editor-name">
                        <Input className="!h-8" value={d.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} onBlur={renameRunning} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} placeholder="Campaign name, like December payment reminders" aria-label="Campaign name" />
                    </div>
                    <Badge tone={statusTone} dot>
                        {d.status ? d.status[0].toUpperCase() + d.status.slice(1) : "New"}
                    </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {dirty && <span className="text-[12px] text-fg-3">Unsaved changes</span>}
                    {d.id && d.status === "paused" && (
                        <Button variant="secondary" size="sm" icon={Play} loading={busy === "resume"} disabled={!!busy} onClick={() => save(true)}>
                            Save &amp; resume
                        </Button>
                    )}
                    <Button variant="primary" size="sm" icon={Save} data-guide="wa-editor-save" loading={busy === "save"} disabled={!!busy || locked} title={locked ? "Pause the campaign to change it" : undefined} onClick={() => save(false)}>
                        {d.id ? "Save" : "Create campaign"}
                    </Button>
                </div>
            </div>

            {/* one row for the tabs and the notices, so the editor keeps the height */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <Tabs
                    variant="line"
                    className="shrink-0"
                    value={tab}
                    onChange={(t) => setTab(t as Tab)}
                    tabs={[
                        { value: "flow", label: "Flow", icon: Workflow },
                        { value: "leads", label: "Leads & data", icon: Database },
                    ]}
                />
                {(locked || (d.hasProgress && !(embedded && d.status === "draft"))) && (
                    <p role="note" className="flex min-w-0 flex-1 basis-[320px] items-center gap-1.5 text-[12px] leading-snug text-fg-2">
                        {locked ? <TriangleAlert size={13} className="shrink-0 text-warning" /> : <Info size={13} className="shrink-0 text-brand" />}
                        <span>
                            <span className="font-semibold text-fg">{locked ? "This campaign is running." : "Leads are already in this campaign."}</span>{" "}
                            {locked ? `You can look around, but pause it ${embedded ? "at the top of this outreach" : "from the campaign list"} to change it.` : "A changed step applies to leads who haven't reached it yet. Messages already sent stay as they were."}
                        </span>
                    </p>
                )}
                {problems.length > 0 && dirty && (
                    <p className="flex items-start gap-1.5 text-[12px] text-warning">
                        <TriangleAlert size={13} className="mt-[1px] shrink-0" />
                        {plural(problems.length, "thing")} to finish before saving. {problems[0]}
                    </p>
                )}
            </div>
            {sampleError && <Callout tone="red" title="Couldn't load your leads">{sampleError}</Callout>}

            {tab === "flow" && (
                <div
                    className={cx(
                        "grid items-start gap-3 lg:min-h-[400px] lg:flex-1 lg:basis-0 lg:grid-rows-[minmax(0,1fr)] lg:items-stretch",
                        showPanel ? "lg:grid-cols-[minmax(0,1fr)_340px]" : "lg:grid-cols-[minmax(0,1fr)]",
                        showTemplates && !locked ? (showPanel ? "xl:grid-cols-[190px_minmax(0,1fr)_390px] 2xl:grid-cols-[240px_minmax(0,1fr)_440px]" : "xl:grid-cols-[190px_minmax(0,1fr)] 2xl:grid-cols-[240px_minmax(0,1fr)]") : showPanel ? "xl:grid-cols-[minmax(0,1fr)_390px] 2xl:grid-cols-[minmax(0,1fr)_440px]" : "xl:grid-cols-[minmax(0,1fr)]",
                    )}
                >
                    <FlowCanvas
                        showTemplates={showTemplates}
                        tools={
                            <>
                                <span className="mx-1 h-5 w-px" style={{ background: "var(--line-strong)" }} aria-hidden />
                                {!locked && (
                                    <span className="hidden xl:contents">
                                        <ToolButton icon={LayoutTemplate} label={showTemplates ? "Hide templates" : "Show templates"} on={showTemplates} onClick={() => setShowTemplates((v) => !v)} />
                                    </span>
                                )}
                                <ToolButton icon={PanelRight} label={showPanel ? "Hide details" : "Show details"} on={showPanel} onClick={() => setShowPanel((v) => !v)} />
                                <ToolButton icon={focused ? Minimize2 : Maximize2} label={focused ? "Leave focus view (Esc)" : "Focus view: just the editor"} on={focused} onClick={() => setFocused((v) => !v)} />
                            </>
                        }
                        steps={d.steps}
                        views={views}
                        templates={usable}
                        selected={selected}
                        onSelect={choose}
                        locked={locked}
                        start={{ title: sample ? plural(sample.total, "lead") : "Leads", detail: sample ? (sample.total ? startDetail : "Upload your data to begin") : "Loading…", warn: Boolean(sample && !sample.total) }}
                        rules={{ title: d.send_days.length ? hoursText(campaignHours(d)) : "No days picked", detail: [...extraFacts(d), d.schedule.lead_time ? "Each lead's local time" : `${d.timezone} time`].join(" · ") }}
                        zone={d.timezone}
                        end={d.stop_on_reply ? "Ends here, or as soon as they reply" : "Ends here"}
                        onInsert={add}
                        onReplace={(i, key) => {
                            setSteps((steps) => steps.map((s, j) => (j === i ? withTemplate(s, key) : s)));
                            choose(d.steps[i].uid);
                        }}
                        onMove={move}
                        onDuplicate={duplicate}
                        onRemove={remove}
                        onWait={(i, w) => setSteps((steps) => steps.map((s, j) => (j === i ? { ...s, ...w } : s)))}
                    />
                    <div ref={panel} data-guide="wa-editor-panel" className={cx("min-w-0 scroll-mt-20 border-t border-tint/[0.08] pt-4 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:border-l lg:border-t-0 lg:pb-16 lg:pl-4 lg:pt-0", !showPanel && "lg:hidden")}>
                        {selected === "start" ? (
                            <div className="space-y-4">
                                <div>
                                    <p className="text-[12px] font-medium text-fg-3">Start</p>
                                    <p className="text-[15px] font-semibold text-fg">Who gets it</p>
                                </div>
                                <Field label="Leads to look at" hint="Counts and previews use these leads.">
                                    <Select value={audience} onChange={(e) => setAudience(e.target.value)} options={embedded ? audienceOptions.filter((o) => o.value === "campaign") : audienceOptions} aria-label="Leads to look at" />
                                </Field>
                                <div className="flex flex-col gap-2">
                                    <Button variant="primary" icon={UploadCloud} onClick={openUploader}>
                                        {embedded ? "Add leads to the outreach" : "Upload your data"}
                                    </Button>
                                    <Button variant="ghost" icon={Database} onClick={() => setTab("leads")}>
                                        See every lead and column
                                    </Button>
                                </div>
                            </div>
                        ) : selected === "rules" ? (
                            <CampaignRules d={d} numbers={numbers} countries={countries} people={sample?.total ?? 0} locked={locked} onChange={set} />
                        ) : (
                            step && (
                                <div className="space-y-4">
                                {/* the two things done with a message: write it, and see it on the phone */}
                                <div className="sticky top-0 z-10 bg-canvas" data-guide="wa-editor-preview">
                                    <Tabs
                                        variant="line"
                                        className="w-full [&>button]:flex-1 [&>button]:justify-center"
                                        value={panelView}
                                        onChange={(v) => setPanelView(v as "message" | "preview")}
                                        tabs={[
                                            { value: "message", label: "Message", icon: PenLine },
                                            { value: "preview", label: "Preview & test", icon: Smartphone },
                                        ]}
                                    />
                                </div>
                                <VersionBar step={step} version={version} locked={locked} onVersion={setShownVersion} onStart={startTest} onStop={stopTest} />
                                <StepInspector
                                    key={`${step.uid}-${version}`}
                                    step={shownStep!}
                                    place={placeText(d.steps, index, d.timezone)}
                                    when={
                                        index > 0 ? (
                                            <>
                                            <StepTimingEditor
                                                timing={step}
                                                index={index}
                                                hours={campaignHours(d)}
                                                zone={d.timezone}
                                                start={d.schedule.start_date}
                                                locked={locked}
                                                problem={timingProblem(index)}
                                                onChange={(p) => setSteps((steps) => steps.map((s) => (s.uid === step.uid ? ({ ...s, ...p } as EditorStep) : s)))}
                                            />
                                            <FollowUpRule value={step.send_if ?? "always"} locked={locked} tracked={d.steps.slice(0, index).some((s) => hasCountedButton(find(s)))} onChange={(send_if) => setSteps((steps) => steps.map((s) => (s.uid === step.uid ? { ...s, send_if } : s)))} />
                                            </>
                                        ) : (
                                            <button type="button" onClick={() => choose("rules")} className="glass-inset flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-[12.5px] text-fg-2 transition-colors hover:text-fg">
                                                <CalendarClock size={15} className="shrink-0" style={{ color: ACCENT }} />
                                                <span className="min-w-0 flex-1">{locked ? "Goes out first" : firstSendText(d) ? `Goes out first, from ${firstSendText(d)}` : "Goes out as soon as you start the campaign"}</span>
                                                <span className="shrink-0 font-medium text-fg">{locked ? "See" : "Change"}</span>
                                            </button>
                                        )
                                    }
                                    index={index}
                                    tpl={tpl}
                                    slots={slots}
                                    templates={usable}
                                    cols={cols}
                                    coverage={version === "b" ? shownCoverage.params : coverages[index].params}
                                    leads={leads}
                                    leadAt={leadAt}
                                    onLead={setLeadAt}
                                    onlySkipped={onlySkipped}
                                    onOnlySkipped={setOnlySkipped}
                                    whenFor={whenFor}
                                    ai={d.ai}
                                    campaignId={d.id}
                                    locked={locked}
                                    onTemplate={(key) => key && editShown(step.uid, (s) => withTemplate(s, key))}
                                    onParam={(k, v) => {
                                        guessed.current.delete(`${step.uid}:${k}`);
                                        editShown(step.uid, (s) => ({ ...s, params: s.params.map((x, j) => (j === k ? v : x)) }));
                                    }}
                                    onKnowledge={() => {
                                        choose("rules");
                                        setTimeout(() => document.getElementById("ai-knowledge")?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
                                    }}
                                    onUpload={openUploader}
                                    view={panelView}
                                />
                                {panelView === "preview" && shownStep!.template && (
                                    <div data-guide="wa-test-send">
                                    <TestSend
                                        template={shownStep!.template}
                                        language={shownStep!.language}
                                        params={shownStep!.params}
                                        leadId={(leads[leadAt] ?? leads[0])?.id}
                                        connectionId={sendingId}
                                        campaignId={d.id}
                                        ai={d.ai}
                                    />
                                    </div>
                                )}
                                </div>
                            )
                        )}
                    </div>
                </div>
            )}

            {/* stays in place behind the flow, so a file being mapped isn't lost by looking at a step */}
            <div hidden={tab !== "leads"}>
                <LeadsTab
                    audience={audience}
                    audienceOptions={audienceOptions}
                    onAudience={setAudience}
                    sample={sample}
                    cols={cols}
                    steps={d.steps}
                    labels={slots.map((s) => s.label)}
                    stepIdx={index}
                    onStep={(i) => setSelected(d.steps[i].uid)}
                    canAdd={!embedded && Boolean(d.id) && !inCampaign && d.status !== "completed"}
                    adding={busy === "add"}
                    onAdd={addLeads}
                    onLabelsSaved={loadSample}
                    uploading={uploading}
                    onUploading={(on) => (on && embedded ? embedded.onAddLeads() : setUploading(on))}
                    onUploaded={onUploaded}
                    timezone={d.timezone}
                    saved={Boolean(d.id)}
                    running={locked}
                />
            </div>
        </div>
    );
}
