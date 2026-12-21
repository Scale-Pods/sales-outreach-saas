/**
 * E-mail alerts for WhatsApp replies, using the same recipients and categories as email reply alerts
 * (workspace notification settings: positive, negative, out of office, all replies).
 * WhatsApp adds its own keywords ("whatsapp.notify" setting): a reply containing one counts as positive.
 * At most one alert per contact per hour, so a chatty conversation doesn't flood the inbox.
 */
import { db, eq } from "@/lib/supabase/admin";
import { sendMail } from "@/lib/platform/mailer";
import { getWorkspaceNotificationSettings } from "@/lib/email/reply-notifications";
import { resolveRecipients } from "@/lib/email/notification-recipients";
import type { NotificationCategoryKey } from "@/lib/email/notification-recipients";
import { INTENT_HINTS } from "@/lib/saas/reply-triggers";

export type WhatsAppNotifySettings = { keywords: string; positive: boolean; all: boolean };
export const DEFAULT_NOTIFY: WhatsAppNotifySettings = { keywords: "", positive: true, all: false };

const POSITIVE = ["interested", "meeting", "pricing"];
const NEGATIVE = ["not_interested", "wrong_person"];

/** positive / negative / ooo, or null for a plain reply. Keywords from the workspace count as positive. */
export function classifyReply(text: string, keywords = ""): { category: NotificationCategoryKey | null; matched: string | null } {
    const lower = String(text || "").toLowerCase();
    const custom = keywords.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
    const hit = custom.find((k) => lower.includes(k));
    if (hit) return { category: "positive", matched: hit };
    const has = (intent: string) => (INTENT_HINTS[intent] ?? []).some((k) => k !== "?" && lower.includes(k));
    if (NEGATIVE.some(has)) return { category: "negative", matched: null };
    if (has("ooo")) return { category: "ooo", matched: null };
    if (POSITIVE.some(has)) return { category: "positive", matched: null };
    return { category: null, matched: null };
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
}): Promise<{ sent: number; category: string | null; reason?: string }> {
    const [row] = await db.get<{ value: Partial<WhatsAppNotifySettings> }[]>(
        `workspace_settings?workspace_id=${eq(input.workspaceId)}&key=eq.whatsapp.notify&select=value&limit=1`,
    ).catch(() => []);
    const cfg = { ...DEFAULT_NOTIFY, ...(row?.value ?? {}) };
    const { category: found, matched } = classifyReply(input.text, cfg.keywords);
    const category: NotificationCategoryKey | null = found === "positive" && (cfg.positive || matched) ? "positive" : found && found !== "positive" ? found : cfg.all ? "all" : null;
    if (!category) return { sent: 0, category: null, reason: "not_notifiable" };

    // one alert per contact per hour
    const since = new Date(Date.now() - 3600_000).toISOString();
    const recent = await db
        .get<{ id: string }[]>(
            `channel_messages?workspace_id=${eq(input.workspaceId)}&channel=eq.whatsapp&direction=eq.inbound&contact=${eq(input.contact)}&meta->>notified=eq.true&sent_at=gte.${encodeURIComponent(since)}&select=id&limit=1`,
        )
        .catch(() => []);
    if (recent.length) return { sent: 0, category, reason: "recently_notified" };

    const settings = await getWorkspaceNotificationSettings(input.workspaceId);
    const { recipients } = await resolveRecipients(input.workspaceId, input.campaignId, category, settings);
    const to = recipients.map((r) => r.email).filter(Boolean);
    if (!to.length) return { sent: 0, category, reason: "no_recipients" };

    const who = input.name ? `${input.name} (${input.contact})` : input.contact;
    const label = category === "positive" ? (matched ? `mentioned “${matched}”` : "looks interested") : category === "negative" ? "isn't interested" : category === "ooo" ? "is away" : "replied";
    const link = `${(input.appUrl || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "")}/dashboard/whatsapp/messages`;
    const ok = await sendMail({
        to,
        purpose: "alert",
        subject: `WhatsApp: ${input.name || input.contact} ${label}`,
        text: `${who} ${label} on WhatsApp:\n\n${input.text.slice(0, 1000)}\n\nOpen the conversation: ${link}`,
        html: `<p><strong>${esc(who)}</strong> ${esc(label)} on WhatsApp:</p><blockquote style="border-left:3px solid #10B981;padding-left:10px;color:#333">${esc(input.text.slice(0, 1000)).replace(/\n/g, "<br>")}</blockquote><p><a href="${esc(link)}">Open the conversation</a></p>`,
    }).catch(() => false);
    if (ok) {
        const [m] = await db.get<{ meta: any }[]>(`channel_messages?id=${eq(input.messageId)}&select=meta&limit=1`).catch(() => []);
        await db.update(`channel_messages?id=${eq(input.messageId)}`, { meta: { ...(m?.meta ?? {}), notified: true, notify_category: category } }).catch(() => undefined);
    }
    return { sent: ok ? to.length : 0, category };
}
