/**
 * The test chat on the AI replies settings: a person writes as the customer and sees what the AI would
 * do, with the same rules, prompt and knowledge as a real chat. Nothing is sent, saved or put in the CRM.
 * It costs credits like a real reply and has its own daily limit (ai-limits.ts).
 */
import { withBusinessProfile } from "@/lib/ai/business-profile";
import { classifyInboundReply } from "@/lib/email/reply-classifier";
import { isOutOfCredits } from "@/lib/credits/charge";
import { db, eq } from "@/lib/supabase/admin";
import { defaultAiConfig, type AiConfig } from "@/lib/saas/channels";
import { composeReply, followUpTrigger, leadCard, leadCardText, loadAiSetup, planReply, withinHours, type LeadCard } from "./ai-reply";
import { resolveRuleTemplate, waitWords } from "./rule-actions";
import { holdingText } from "@/lib/agents/reply-policy";
import { NO_CREDITS_MESSAGE } from "./ai-limits";
import { isOptOutText } from "./inbound";
import { groupOf } from "./reply-groups";

export type TestTurn = { from: "customer" | "business"; text: string };

export type TestResult =
    | { ok: false; error: string }
    | {
          ok: true;
          /** what would happen to the customer's last message */
          outcome: "send" | "approve" | "later" | "handoff" | "stop" | "opted_out" | "quiet";
          /** in plain words */
          note: string;
          reply: string | null;
          /** the "our team will get back to you" message they would get meanwhile */
          holding: string | null;
          rule: string | null;
          /** the reply is an approved template's words, not the AI's */
          template?: boolean;
          /** which knowledge the reply was written from, and what the AI was told about the lead */
          sources: string[];
          lead: string;
          credits: number;
          /** false while the settings were never saved: real chats get no AI reply until they are */
          saved: boolean;
      };

const QUIET: Record<string, string> = {
    low_information: "No reply: a short “ok” or “thanks” that closes the chat needs no answer.",
    automated_message: "No reply: this reads like an automatic message.",
    asked_to_stop: "No reply: this reads like a request to stop, so your team is told.",
    no_trigger: "No rule covers this and other messages are set not to be answered, so your team is told.",
    action_not_on_whatsapp: "This rule isn't set up and other messages are set not to be answered, so your team is told.",
};

/** What a customer can send besides words. A voice note carries none. */
export const TEST_ATTACHMENTS = ["photo", "file", "voice note"] as const;
export type TestAttachment = (typeof TEST_ATTACHMENTS)[number];

async function testLead(workspaceId: string, leadId: string): Promise<LeadCard | null> {
    const [lead] = await db.get<{ id: string }[]>(`leads?workspace_id=${eq(workspaceId)}&id=${eq(leadId)}&select=id&limit=1`);
    return lead ? leadCard(workspaceId, "", lead.id) : null;
}

export async function runTestChat(input: { workspaceId: string; transcript: TestTurn[]; leadId?: string | null; config?: Partial<AiConfig>; /** what their last message came with */ attachment?: TestAttachment | null }): Promise<TestResult> {
    const { workspaceId, transcript } = input;
    const last = transcript[transcript.length - 1];
    if (!last || last.from !== "customer") return { ok: false, error: "Write a message as the customer first." };
    if (await isOutOfCredits(workspaceId)) return { ok: false, error: NO_CREDITS_MESSAGE };
    const saved = await loadAiSetup(workspaceId);
    // what's on screen, saved or not; knowledge is the saved one
    const typed = { ...saved, config: { ...saved.config, ...(input.config ?? {}) } };
    // the business profile fills the same gaps in an unsaved draft as it will once saved
    const setup = input.config ? withBusinessProfile(typed, saved.shared, Boolean(input.config.tone), defaultAiConfig("whatsapp").tone) : typed;
    const { config } = setup;
    const lead = input.leadId ? await testLead(workspaceId, input.leadId) : { firstName: "", text: leadCardText(null) };
    if (!lead) return { ok: false, error: "That lead isn't in this workspace any more." };
    // what a real chat would send while the message waits for the team
    const meanwhile = !config.requireApprovalFirst && withinHours(config) ? holdingText(config.holdingMessage) || null : null;
    const done = (outcome: Extract<TestResult, { ok: true }>["outcome"], note: string, rule: string | null = null, toTeam = false) =>
        ({ ok: true, outcome, note, reply: null, holding: toTeam ? meanwhile : null, rule, sources: [], lead: lead.text, credits: 0, saved: saved.saved }) as TestResult;

    const attachment = input.attachment ?? null;
    if (attachment === "voice note") return done("quiet", "The AI can't hear a voice note, so your team is told and answers.", null, true);
    if (isOptOutText(last.text)) return done("opted_out", "They're opted out: they get one confirmation and no more messages.");
    const before = [...transcript.slice(0, -1)].reverse().find((t) => t.from === "business")?.text ?? null;
    const triage = await classifyInboundReply({ workspaceId, inboundBody: last.text, lastOutboundTouch: before }).catch(() => null);
    const sort = triage
        ? { triage, sorted: { group: groupOf({ intent: triage.crm_intent, autoProb: triage.is_auto_reply_prob, text: last.text, seconds: null }), intent: triage.crm_intent, confidence: triage.confidence, urgency: triage.urgency_score, model: triage.classifier_model } }
        : null;
    const plan = await planReply(config, last.text, { workspaceId, sort, ourLast: before });
    if (plan.kind === "handoff") return done("handoff", "The AI stops here and your team takes over for 7 days.", plan.trigger, true);
    if (plan.kind === "stop") return done("stop", "The AI stops all messages to this person and your team is told.", plan.trigger);
    if (plan.kind === "quiet") return done("quiet", QUIET[plan.reason], plan.trigger ?? null);

    const history = transcript.map((t) => ({ direction: t.from === "customer" ? ("inbound" as const) : ("outbound" as const), body: t.text }));
    if (plan.kind === "followup" || plan.kind === "template") {
        const { trigger } = plan;
        const later = plan.kind === "followup";
        const wait = Math.max(0, trigger.delayMinutes || 0);
        // "Someone new" has no name here; in a real chat their WhatsApp profile gives one
        const made = trigger.templateName?.trim() ? await resolveRuleTemplate({ workspaceId, contact: null, trigger, leadId: input.leadId, fallbackName: input.leadId ? undefined : "Alex" }) : null;
        if (made && !made.ok) return done("quiet", `The template can't be sent and your team is told. ${made.problem}`, trigger.name, true);
        const written = made ? null : await composeReply({ workspaceId, setup, history, trigger: followUpTrigger(trigger), lead, feature: "whatsapp.test_chat", attachment: attachment ?? undefined });
        if (written && !written.ok) return written;
        const reply = made?.ok ? made.preview : written?.ok ? written.text : "";
        const asDraft = !later && (plan.asDraft || Boolean(attachment));
        const over = !later && !asDraft && transcript.filter((t) => t.from === "business").length >= Math.max(0, config.maxAutoReplies || 0);
        if (over) return done("handoff", "The AI has reached your limit of replies per person per day, so your team answers until tomorrow.", trigger.name, true);
        const inHours = withinHours(config, new Date(Date.now() + wait * 60_000));
        const outcome = asDraft || (!later && !inHours) ? "approve" : later || wait > 0 ? "later" : "send";
        const note = later
            ? `Nothing is sent now. This follow-up is due in ${waitWords(wait)}${config.requireApprovalFirst ? " and would then wait for your OK" : ""}. It's dropped if they write again first.`
            : outcome === "approve"
              ? "This template would wait for you to check and send it."
              : outcome === "later"
                ? `This template would go after ${waitWords(wait)}, unless they write again first.`
                : "This template would be sent by itself.";
        return { ok: true, outcome, note, reply, template: Boolean(made), holding: !later && outcome === "approve" && inHours ? meanwhile : null, rule: trigger.name, sources: written?.ok ? written.sources : [], lead: lead.text, credits: written?.ok ? written.credits : 0, saved: saved.saved };
    }

    const { trigger } = plan;
    const asDraft = plan.asDraft || Boolean(attachment);
    const earlier = transcript.filter((t) => t.from === "business").length;
    const cap = Math.max(0, config.maxAutoReplies || 0);
    if (!asDraft && earlier >= cap) return done("handoff", `The AI has replied ${earlier} times, your limit per person per day, so your team answers until tomorrow.`, trigger.name, true);

    const out = await composeReply({ workspaceId, setup, history, trigger, lead, feature: "whatsapp.test_chat", attachment: attachment ?? undefined });
    if (!out.ok) return out;
    const delay = Math.max(0, trigger.delayMinutes || 0);
    const inHours = withinHours(config, new Date(Date.now() + delay * 60_000));
    const outcome = asDraft || out.person || !inHours ? "approve" : delay > 0 ? "later" : "send";
    const note = out.person
        ? "The AI isn't sure, or they seem to want a person: this reply would wait for you, and your team is told."
        : attachment
          ? `The AI can't see a ${attachment}, so this reply would wait for you to check.`
          : asDraft
            ? "This reply would wait for you to check and send it."
            : !inHours
              ? "It's outside your office hours, so this reply would wait for you."
              : outcome === "later"
                ? `The AI would send this after ${delay} minutes.`
                : config.businessHoursOnly
                  ? "The AI would send this by itself in office hours; outside them it waits for you."
                  : "The AI would send this by itself.";
    const holding = outcome === "approve" && inHours ? meanwhile : null;
    return { ok: true, outcome, note, reply: out.text, holding, rule: trigger.name, sources: out.sources, lead: lead.text, credits: out.credits, saved: saved.saved };
}
