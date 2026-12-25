/**
 * The campaign's day sequence as the flow editor changes it. Waits belong to a place in the sequence
 * and messages to the step dropped there, so moving a message never changes when messages go out.
 * Pure functions, shared by the page and the tests.
 */
export type FlowStep = { template: string; language: string; params: string[]; delay_days: number; delay_hours: number };

export const MAX_STEPS = 10;
export const DEFAULT_WAIT = { delay_days: 2, delay_hours: 0 };
type Message = Pick<FlowStep, "template" | "language" | "params">;
type Wait = Pick<FlowStep, "delay_days" | "delay_hours">;
const waitOf = (s: FlowStep): Wait => ({ delay_days: s.delay_days, delay_hours: s.delay_hours });
const messageOf = (s: FlowStep): Message => ({ template: s.template, language: s.language, params: s.params });
const NOW: Wait = { delay_days: 0, delay_hours: 0 };

/** Puts a message in at `at` (0 is first). The one it pushes down follows after the usual wait. */
export function insertStep<S extends FlowStep>(steps: S[], at: number, message: Message, wait: Wait = DEFAULT_WAIT): S[] {
    if (steps.length >= MAX_STEPS) return steps;
    const i = Math.max(0, Math.min(steps.length, at));
    const next = [...steps];
    next.splice(i, 0, { ...message, ...(i === 0 ? NOW : wait) } as S);
    if (i === 0 && next[1]) next[1] = { ...next[1], ...wait };
    return next;
}

/** Moves the message at `from` so that it stands at `to`; the waits stay where they are. */
export function moveStep<S extends FlowStep>(steps: S[], from: number, to: number): S[] {
    if (from === to || !steps[from] || to < 0 || to >= steps.length) return steps;
    const messages = steps.map(messageOf);
    messages.splice(to, 0, ...messages.splice(from, 1));
    return steps.map((s, i) => ({ ...s, ...messages[i] }));
}

export function removeStep<S extends FlowStep>(steps: S[], at: number): S[] {
    if (steps.length <= 1) return steps;
    const next = steps.filter((_, i) => i !== at);
    if (at === 0) next[0] = { ...next[0], ...NOW };
    return next;
}

/** Where a drop on the gap before `gap` lands the step dragged from `from` (its own two gaps change nothing). */
export const gapToIndex = (from: number, gap: number) => (gap > from ? gap - 1 : gap);

/** The day a step goes out, counting the first message as day 1. */
export function dayOf(steps: FlowStep[], at: number): number {
    let hours = 0;
    for (let i = 1; i <= at && i < steps.length; i++) {
        const w = waitOf(steps[i]);
        hours += (w.delay_days || 0) * 24 + (w.delay_hours || 0);
    }
    return Math.floor(hours / 24) + 1;
}

/** "2 days", "1 day 4 hours", "Right away". */
export function waitText(s: Wait): string {
    const parts = [s.delay_days ? `${s.delay_days} day${s.delay_days === 1 ? "" : "s"}` : "", s.delay_hours ? `${s.delay_hours} hour${s.delay_hours === 1 ? "" : "s"}` : ""].filter(Boolean);
    return parts.join(" ") || "Right away";
}
