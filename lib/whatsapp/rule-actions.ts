/**
 * Server only: the two reply rules that send something other than an AI reply.
 *   template           sends an approved template, filled in from the lead
 *   schedule_followup  messages them later: an approved template at any time, or without one a text the
 *                      AI writes, which WhatsApp delivers only inside 24 hours of their last message
 */
import { db, eq } from "@/lib/supabase/admin";
import type { ReplyTrigger } from "@/lib/saas/channels";
import { resolveSender } from "./connections";
import { rowSlots, sendBlockers, joinReasons, type RawMetaComponent } from "./meta-template";
import { sendingRules } from "./opt-in";
import { ratingOf, roomLeft, sharedLimit, sharingLimit } from "./protection";
import { fillTemplate, isAiParam, leadNames, resolveParamValue, type LeadLike } from "./variables";
import { writtenTo } from "./written-to";

/** A template as kept with a waiting draft: what was shown is what goes, from the number it was checked on. */
export type RuleTemplate = { name: string; language: string; bodyParams: string[]; connectionId: string | null };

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

type TemplateRow = {
    name: string;
    language: string;
    status: string | null;
    category: string | null;
    body_text: string | null;
    components: RawMetaComponent[] | null;
    parameter_format: string | null;
};

async function profileFirstName(workspaceId: string, contact: string): Promise<string> {
    const [msg] = await db
        .get<{ contact_name: string | null }[]>(`channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&direction=eq.inbound&contact=${eq(contact)}&contact_name=not.is.null&select=contact_name&order=sent_at.desc&limit=1`)
        .catch(() => []);
    return msg?.contact_name?.trim().split(/\s+/)[0]?.slice(0, 60) ?? "";
}

export type ResolvedTemplate = { ok: true; template: RuleTemplate; preview: string } | { ok: false; problem: string };

/**
 * The rule's template, checked as approved on the number this chat is with, with the lead's details in it.
 * A value the lead doesn't have (and no "if empty" text) stops it: nothing is sent with a gap.
 */
export async function resolveRuleTemplate(input: {
    workspaceId: string;
    contact: string | null;
    trigger: Pick<ReplyTrigger, "templateName" | "templateLanguage" | "templateParams">;
    leadId?: string | null;
    connectionId?: string | null;
    /** a name to use when the team's list has none; else the one on their WhatsApp profile */
    fallbackName?: string;
}): Promise<ResolvedTemplate> {
    const { workspaceId, contact, trigger } = input;
    const name = trigger.templateName?.trim();
    if (!name) return { ok: false, problem: "The rule has no template chosen." };
    const sender = await resolveSender(workspaceId, { connectionId: input.connectionId, contact });
    if (!sender.ok) return { ok: false, problem: sender.error };
    const connectionId = sender.sender.connection?.id ?? null;
    const language = trigger.templateLanguage?.trim();
    const [row] = await db.get<TemplateRow[]>(
        `whatsapp_templates?${connectionId ? `connection_id=${eq(connectionId)}` : `workspace_id=${eq(workspaceId)}`}&name=${eq(name)}${language ? `&language=${eq(language)}` : ""}&status=eq.APPROVED&select=*&limit=1`,
    );
    if (!row) return { ok: false, problem: `The template “${name}” isn't approved for this number.` };
    if (row.components?.length) {
        const blockers = sendBlockers({ components: row.components, category: row.category, parameterFormat: row.parameter_format });
        if (blockers.length) return { ok: false, problem: `The template “${name}” can't be sent from this app, because ${joinReasons(blockers)}.` };
    }

    const [found] =
        input.leadId || contact
            ? await db.get<LeadLike[]>(`leads?workspace_id=${eq(workspaceId)}&${input.leadId ? `id=${eq(input.leadId)}` : `phone_e164=${eq(contact!)}`}&select=*&limit=1`)
            : [];
    let lead: LeadLike = found ?? {};
    const names = leadNames(lead);
    if (!names.first && !names.last) {
        const first = input.fallbackName || (contact ? await profileFirstName(workspaceId, contact) : "");
        if (first) lead = { ...lead, first_name: first };
    }
    const slots = rowSlots(row);
    const params = slots.map((_, i) => String(trigger.templateParams?.[i] ?? ""));
    const values: string[] = [];
    for (const [i, slot] of slots.entries()) {
        // a line the AI writes belongs to campaigns, where a person can preview it first
        if (isAiParam(params[i])) return { ok: false, problem: `The template “${name}” has an AI line, which reply rules don't write.` };
        const r = resolveParamValue(params[i], lead, params);
        const value = r.ok ? r.value : "";
        if (!value && !slot.optional) return { ok: false, problem: `There's nothing to put in ${slot.label} of “${name}” for this person.` };
        values.push(value);
    }
    const body = values.filter((_, i) => slots[i].kind === "body");
    return {
        ok: true,
        template: { name: row.name, language: row.language || "en", bodyParams: values, connectionId },
        preview: row.body_text ? fillTemplate(row.body_text, body) : `[template ${row.name}] ${body.join(" | ")}`,
    };
}

type NumberRow = { id: string; status: string; waba_id?: string | null; business_id?: string | null; messaging_limit_tier?: string | null; payment?: Record<string, unknown> | null; quality_rating?: string | null };

/**
 * Whether Meta's daily limit still has room to write to this person first. Only asked outside the
 * 24-hour window; inside it a template is part of the conversation. Counted as campaigns count it.
 */
export async function hasTemplateRoom(workspaceId: string, contact: string, connectionId: string | null): Promise<boolean> {
    const numbers = await db.get<NumberRow[]>(`whatsapp_connections?workspace_id=${eq(workspaceId)}&select=*`);
    const number = numbers.find((n) => n.id === connectionId) ?? null;
    const sharing = number ? sharingLimit(number, numbers) : [];
    const limit = number ? sharedLimit(sharing) : sharedLimit([]);
    const scope = number ? `connection_id=in.(${sharing.map((n) => encodeURIComponent(n.id)).join(",")})` : `workspace_id=${eq(workspaceId)}`;
    const people = await writtenTo(scope, limit);
    // someone already written to today doesn't count twice
    if (people.has(contact)) return true;
    const rules = await sendingRules(workspaceId);
    return roomLeft({ limit, used: people.size, rating: ratingOf(number?.quality_rating), protect: rules.protectRating }).left > 0;
}
