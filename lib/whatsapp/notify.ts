/**
 * E-mail alerts for WhatsApp replies, using the same recipients and categories as email reply alerts
 * (workspace notification settings: positive, negative, out of office, all replies).
 * WhatsApp adds its own keywords ("whatsapp.notify" setting): a reply containing one counts as positive.
 * At most one alert per contact per hour, so a chatty conversation doesn't flood the inbox, except when a
 * person is needed (the AI handed off, or a reply waits for approval): that alert always goes.
 * The link opens that conversation, where the reader can take over from the AI or hand it back.
 */
import { db, eq } from "@/lib/supabase/admin";
import { sendMail } from "@/lib/platform/mailer";
import { getWorkspaceNotificationSettings } from "@/lib/email/reply-notifications";
import { resolveRecipients } from "@/lib/email/notification-recipients";
import type { NotificationCategoryKey } from "@/lib/email/notification-recipients";
import { INTENT_HINTS } from "@/lib/saas/reply-triggers";

export type WhatsAppNotifySettings = {
    keywords: string;
    positive: boolean;
    all: boolean;
    callback: boolean;
    meeting: boolean;
    question: boolean;
};
export const DEFAULT_NOTIFY: WhatsAppNotifySettings = {
    keywords: "",
    positive: true,
    all: false,
    callback: true,
    meeting: true,
    question: false,
};

export type ReplyAlertSubtype = "positive" | "callback" | "meeting" | "question" | "negative" | "ooo";

const POSITIVE = ["interested", "pricing"];
const NEGATIVE = ["not_interested", "wrong_person"];
const CALLBACK_HINTS = ["call me back", "call back", "callback", "give me a call", "ring me", "call tomorrow", "call later", "phone call"];
const MEETING_HINTS = ["book a", "schedule a", "meeting", "calendar", "calendly", "demo", "slot", "zoom", "google meet", "talk this week", "15 min", "30 min"];
const QUESTION_HINTS = ["?", "how does", "what is", "can you", "does it", "tell me more", "more info", "how much", "what's the"];

/**
 * Classifies an inbound WhatsApp reply into a notification category + specific subtype
 * (positive, callback, meeting, question, negative, ooo). Custom workspace keywords count as positive.
 */
export function classifyReply(
    text: string,
    keywords = "",
): { category: NotificationCategoryKey | null; subtype: ReplyAlertSubtype | null; matched: string | null } {
    const lower = String(text || "").toLowerCase();
    const custom = keywords.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
    const hit = custom.find((k) => lower.includes(k));
    if (hit) return { category: "positive", subtype: "positive", matched: hit };
    const has = (intent: string) => (INTENT_HINTS[intent] ?? []).some((k) => k !== "?" && lower.includes(k));
    if (NEGATIVE.some(has)) return { category: "negative", subtype: "negative", matched: null };
    if (has("ooo")) return { category: "ooo", subtype: "ooo", matched: null };
    if (CALLBACK_HINTS.some((k) => lower.includes(k))) return { category: "positive", subtype: "callback", matched: null };
    if (MEETING_HINTS.some((k) => lower.includes(k)) || has("meeting")) return { category: "positive", subtype: "meeting", matched: null };
    if (POSITIVE.some(has)) return { category: "positive", subtype: "positive", matched: null };
    if (QUESTION_HINTS.some((k) => lower.includes(k))) return { category: "all", subtype: "question", matched: null };
    return { category: null, subtype: null, matched: null };
}

/** The conversation itself, not the list: /dashboard/whatsapp/messages?contact=%2B91… */
export function conversationLink(contact: string, appUrl?: string) {
    return `${(appUrl || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "")}/dashboard/whatsapp/messages?contact=${encodeURIComponent(contact)}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function notifyWhatsAppReply(input: {
    workspaceId: string;
    messageId: string;
    contact: string;
    name: string | null;
    text: string;
    campaignId: string | null;
    appUrl?: string;
    /** the AI handed the chat to a person, or wrote a draft that waits for approval */
    needsPerson?: "handoff" | "draft" | null;
    trigger?: string | null;
}): Promise<{ sent: number; category: string | null; reason?: string }> {
    const [row] = await db.get<{ value: Partial<WhatsAppNotifySettings> }[]>(
        `workspace_settings?workspace_id=${eq(input.workspaceId)}&key=eq.whatsapp.notify&select=value&limit=1`,
    ).catch(() => []);
    const cfg = { ...DEFAULT_NOTIFY, ...(row?.value ?? {}) };
    const { category: found, subtype, matched } = classifyReply(input.text, cfg.keywords);
    const needs = input.needsPerson ?? null;
    // a person is needed: it goes to the people who get "positive" alerts (the default), whatever the wording
    const category: NotificationCategoryKey | null = needs
        ? "positive"
        : subtype === "callback" && cfg.callback
          ? "positive"
          : subtype === "meeting" && cfg.meeting
            ? "positive"
            : subtype === "question" && cfg.question
              ? "positive"
              : subtype === "positive" && (cfg.positive || matched)
                ? "positive"
                : found && found !== "positive" && subtype !== "question"
                  ? found
                  : cfg.all
                    ? "all"
                    : null;
    if (!category) return { sent: 0, category: null, reason: "not_notifiable" };

    // one alert per contact per hour
    const since = new Date(Date.now() - 3600_000).toISOString();
    const recent = await db
        .get<{ id: string }[]>(
            `channel_messages?workspace_id=${eq(input.workspaceId)}&channel=eq.whatsapp&direction=eq.inbound&contact=${eq(input.contact)}&meta->>notified=eq.true&sent_at=gte.${encodeURIComponent(since)}&select=id&limit=1`,
        )
        .catch(() => []);
    if (recent.length && !needs) return { sent: 0, category, reason: "recently_notified" };

    const settings = await getWorkspaceNotificationSettings(input.workspaceId);
    const { recipients } = await resolveRecipients(input.workspaceId, input.campaignId, category, settings);
    const to = recipients.map((r) => r.email).filter(Boolean);
    if (!to.length) return { sent: 0, category, reason: "no_recipients" };

    const who = input.name ? `${input.name} (${input.contact})` : input.contact;
    const label =
        needs === "handoff"
            ? "needs a person"
            : needs === "draft"
              ? "got an AI reply that waits for your approval"
              : subtype === "callback"
                ? "asked for a callback"
                : subtype === "meeting"
                  ? "asked to book a meeting"
                  : subtype === "question"
                    ? "asked a question"
                    : category === "positive"
                      ? matched
                          ? `mentioned “${matched}”`
                          : "looks interested"
                      : category === "negative"
                        ? "isn't interested"
                        : category === "ooo"
                          ? "is away"
                          : "replied";
    const link = conversationLink(input.contact, input.appUrl);
    const takeOver = `${link}&take_over=1`;
    const why =
        needs === "handoff"
            ? `The AI stopped replying to this chat${input.trigger ? ` (trigger: ${input.trigger})` : ""} and paused for 7 days. Reply yourself, or hand it back to the AI.`
            : needs === "draft"
              ? "Open the conversation to send, edit or dismiss the AI's reply."
              : "Open the conversation to reply yourself (take over from the AI) or leave it to the AI.";
    const ok = await sendMail({
        to,
        purpose: "alert",
        subject: `WhatsApp: ${input.name || input.contact} ${label}`,
        text: `${who} ${label} on WhatsApp:\n\n${input.text.slice(0, 1000)}\n\n${why}\n\nOpen the conversation: ${link}${needs === "handoff" ? "" : `\nTake over from the AI: ${takeOver}`}`,
        html:
            `<p><strong>${esc(who)}</strong> ${esc(label)} on WhatsApp:</p>` +
            `<blockquote style="border-left:3px solid #10B981;padding-left:10px;color:#333">${esc(input.text.slice(0, 1000)).replace(/\n/g, "<br>")}</blockquote>` +
            `<p style="color:#555">${esc(why)}</p>` +
            `<p><a href="${esc(link)}" style="display:inline-block;background:#10B981;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Open the conversation</a>` +
            (needs === "handoff" ? "" : ` &nbsp; <a href="${esc(takeOver)}">Take over from the AI</a>`) +
            `</p>`,
    }).catch(() => false);
    if (ok) {
        const [m] = await db.get<{ meta: any }[]>(`channel_messages?id=${eq(input.messageId)}&select=meta&limit=1`).catch(() => []);
        await db.update(`channel_messages?id=${eq(input.messageId)}`, { meta: { ...(m?.meta ?? {}), notified: true, notify_category: category } }).catch(() => undefined);
    }
    return { sent: ok ? to.length : 0, category };
}
