/** What a template or follow-up rule needs before it does anything. No server code: the settings screen asks too. */
import type { ReplyTrigger } from "@/lib/saas/channels";
import type { Slot } from "./meta-template";

/** A template's wording with the body's values in place, whether its variables are numbered or named. */
export function templatePreview(body: string, slots: Slot[], values: string[]): string {
    const byName = new Map(slots.flatMap((s, i) => (s.kind === "body" && s.name && values[i] ? [[s.name, values[i]] as const] : [])));
    return body.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (tag, name) => byName.get(name) ?? tag);
}

/** The longest wait for a follow-up with no template: it has to arrive inside WhatsApp's 24 hours. */
export const TEXT_FOLLOWUP_MAX_MINUTES = 24 * 60 - 5;
export const FOLLOWUP_MAX_MINUTES = 30 * 24 * 60;

export const RULE_DRAFT_ACTIONS = ["template", "schedule_followup"];

/** "30 minutes", "5 hours", "3 days". */
export function waitWords(minutes: number): string {
    const [n, unit] = minutes >= 1440 && minutes % 1440 === 0 ? [minutes / 1440, "day"] : minutes >= 60 && minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
    return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * Whether the rule has what it needs. One that doesn't (the starting "follow up later" rules have no
 * wait and no template) sends nothing and leaves the message to the team.
 */
export function ruleReady(t: Pick<ReplyTrigger, "action" | "templateName" | "delayMinutes">): boolean {
    const template = Boolean(t.templateName?.trim());
    if (t.action === "template") return template;
    if (t.action !== "schedule_followup") return false;
    const wait = Number(t.delayMinutes) || 0;
    return wait > 0 && wait <= (template ? FOLLOWUP_MAX_MINUTES : TEXT_FOLLOWUP_MAX_MINUTES);
}
