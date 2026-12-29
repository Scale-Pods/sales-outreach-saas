/**
 * E-mail alerts for WhatsApp replies, using the same recipients and categories as email reply alerts
 * (workspace notification settings: positive, negative, out of office, all replies).
 * WhatsApp adds its own keywords ("whatsapp.notify" setting): a reply containing one counts as positive.
 * At most one alert per contact per hour, so a chatty conversation doesn't flood the inbox, except when a
 * person is needed (the AI handed off, or a reply waits for approval): that alert always goes.
 * The link opens that conversation, where the reader can take over from the AI or hand it back.
 */
import type { NeedsPersonWhy } from "./ai-reply";
import { db, eq } from "@/lib/supabase/admin";
import { sendMail } from "@/lib/platform/mailer";
import { getWorkspaceNotificationSettings } from "@/lib/email/reply-notifications";
import { resolveRecipients } from "@/lib/email/notification-recipients";
import type { NotificationCategoryKey } from "@/lib/email/notification-recipients";
import { classifyReply, type ReplyAlertSubtype } from "./notify-words";
import type { SortedReply } from "./reply-groups";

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

export { classifyReply, type ReplyAlertSubtype };

/**
 * The same, from how the AI sorted the message, as the email alerts do. The workspace's own keywords still
 * count first, and the words above decide when no model could be asked.
 */
export function alertFor(text: string, keywords: string, sorted?: SortedReply | null): ReturnType<typeof classifyReply> {
    const words = classifyReply(text, keywords);
    if (words.matched || !sorted) return words;
    if (sorted.group === "auto") return { category: null, subtype: null, matched: null };
    if (sorted.model === "heuristic") return sorted.group === "ooo" ? { category: "ooo", subtype: "ooo", matched: null } : words;
    switch (sorted.group) {
        case "booking":
            return { category: "positive", subtype: words.subtype === "callback" ? "callback" : "meeting", matched: null };
        case "positive":
            return { category: "positive", subtype: "positive", matched: null };
        case "question":
            return { category: "all", subtype: "question", matched: null };
        case "not_interested":
        case "wrong_person":
        case "opted_out":
            return { category: "negative", subtype: "negative", matched: null };
        case "ooo":
            return { category: "ooo", subtype: "ooo", matched: null };
        default:
            return { category: null, subtype: null, matched: null };
    }
}

/** The conversation itself, not the list: /dashboard/whatsapp/messages?contact=%2B91… */
export function conversationLink(contact: string, appUrl?: string) {
    return `${(appUrl || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "")}/dashboard/whatsapp/messages?contact=${encodeURIComponent(contact)}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** What an alert says when the reason is more exact than "the AI couldn't answer". */
const BECAUSE: Record<NeedsPersonWhy, { label: string; text: string }> = {
    no_rule: { label: "wrote and got no reply", text: "No rule in your AI replies covers this message, and the AI is set not to answer other messages. Reply yourself, or change “Messages no rule covers” in the AI settings." },
    attachment: { label: "sent a voice note or file", text: "The AI can't read voice notes or files, so it didn't answer this one. Open the conversation and reply yourself." },
    cap: { label: "reached your AI reply limit", text: "They've had as many AI replies as your settings allow in 24 hours, so this one is left to you. The AI answers them again after that." },
    repeated: { label: "keeps sending the same message", text: "The same message arrived again and again, so the AI stopped answering it in case it's another system. Open the conversation and check." },
    asked_stop: { label: "may be asking you to stop", text: "This reads like a request to stop, so the AI didn't reply. Open the conversation, and stop messaging them if that's right." },
    paused: { label: "wrote while the AI is paused for them", text: "The AI is paused for this chat, so nothing was sent. Reply yourself, or hand it back to the AI." },
    limit: { label: "wrote and the AI couldn't answer", text: "The AI didn't answer: your AI credits or today's AI limit are used up. Open the conversation and reply yourself." },
    failed: { label: "wrote and the AI couldn't answer", text: "The AI couldn't write or send a reply. Open the conversation and reply yourself." },
    unsure: { label: "got an AI reply that waits for you", text: "The AI wasn't sure of the answer, or they seem to want a person, so its reply wasn't sent. Check it, edit it and send it, or answer yourself." },
    template: { label: "wrote and a template couldn't be sent", text: "A rule in your AI replies tried to use a template, and it couldn't: it isn't approved for this number, it has a value this person doesn't have, or it couldn't be kept for your approval. Reply yourself and check the rule." },
    followup_due: { label: "has a follow-up that waits for you", text: "A follow-up is due and waits for your OK. Open the conversation to send or remove it." },
    stopped: { label: "was stopped by your AI rules", text: "The AI and campaigns stopped messaging them. If that's wrong, open the conversation and resume it." },
};

export async function notifyWhatsAppReply(input: {
    workspaceId: string;
    messageId: string;
    contact: string;
    name: string | null;
    text: string;
    campaignId: string | null;
    appUrl?: string;
    /** the AI handed the chat to a person, wrote a draft that waits for approval, or couldn't answer */
    needsPerson?: "handoff" | "draft" | "unanswered" | null;
    /** why, so the alert says what happened */
    why?: NeedsPersonWhy | null;
    trigger?: string | null;
    /** they got the "our team will get back to you" message */
    told?: boolean;
    /** how the AI sorted the message */
    sorted?: SortedReply | null;
}): Promise<{ sent: number; category: string | null; reason?: string }> {
    const [row] = await db.get<{ value: Partial<WhatsAppNotifySettings> }[]>(
        `workspace_settings?workspace_id=${eq(input.workspaceId)}&key=eq.whatsapp.notify&select=value&limit=1`,
    ).catch(() => []);
    const cfg = { ...DEFAULT_NOTIFY, ...(row?.value ?? {}) };
    const { category: found, subtype, matched } = alertFor(input.text, cfg.keywords, input.sorted);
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
                  : cfg.all && input.sorted?.group !== "auto"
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
    if (recent.length && (!needs || needs === "unanswered")) return { sent: 0, category, reason: "recently_notified" };

    const settings = await getWorkspaceNotificationSettings(input.workspaceId);
    const { recipients } = await resolveRecipients(input.workspaceId, input.campaignId, category, settings);
    const to = recipients.map((r) => r.email).filter(Boolean);
    if (!to.length) return { sent: 0, category, reason: "no_recipients" };

    const who = input.name ? `${input.name} (${input.contact})` : input.contact;
    const said = input.why ? BECAUSE[input.why] : null;
    const label = said
        ? said.label
        : needs === "unanswered"
            ? "wrote and the AI couldn't answer"
            : needs === "handoff"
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
    const why = (input.told ? "They were told your team will get back to them. " : "") + (said
        ? `${said.text}${input.why === "stopped" && input.trigger ? ` (rule: ${input.trigger})` : ""}`
        : needs === "unanswered"
            ? "The AI didn't reply: your AI credits or today's AI limit are used up. Open the conversation and reply yourself."
            : needs === "handoff"
            ? `The AI stopped replying to this chat${input.trigger ? ` (trigger: ${input.trigger})` : ""} and paused for 7 days. Reply yourself, or hand it back to the AI.`
            : needs === "draft"
              ? "Open the conversation to send, edit or dismiss the AI's reply."
              : "Open the conversation to reply yourself (take over from the AI) or leave it to the AI.");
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
