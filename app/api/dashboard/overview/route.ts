import { rangeFilter, readRange, type ServerRange } from "@/lib/date-range";
import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";

/**
 * Home dashboard: email + WhatsApp numbers for the signed-in workspace (voice comes from /api/voice/stats).
 * Read on the server with the service key, always filtered by the session's workspace. ?from=&to= | ?range=all
 *
 * Email numbers follow the email Reports page (app/api/email/reports/outreach): emails sent and replies
 * from `messages`, leads contacted / replied / bounced / unsubscribed from `campaign_leads`, opens and
 * clicks from `email_tracking_events` (bots excluded), positive = CRM status interested / meeting booked / won.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const POSITIVE = ["interested", "meeting_booked", "won"];
const CAMPAIGN_MAIL = "or=(campaign_lead_id.not.is.null,campaign_id.not.is.null)";

export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const range = readRange(new URL(req.url).searchParams);
    const since = (col: string) => rangeFilter(col, range);
    const ws = `workspace_id=${eq(s.workspaceId)}`;
    const safe = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

    const [inboxes, campaigns, steps] = await Promise.all([
        safe(db.get<{ id: string; is_active: boolean | null; connection_status: string | null }[]>(`email_accounts?${ws}&select=id,is_active,connection_status`), []),
        safe(db.get<{ id: string; status: string | null; voice_enabled: boolean | null }[]>(`campaigns?${ws}&select=id,status,voice_enabled`), []),
        safe(db.get<{ campaign_id: string }[]>(`campaign_steps?${ws}&select=campaign_id`), []),
    ]);
    // an email campaign is one with at least one email step (voice-only campaigns have none)
    const emailCampaignIds = new Set(steps.map((x) => x.campaign_id));
    const emailCampaigns = campaigns.filter((c) => emailCampaignIds.has(c.id));

    const [sent, replies, unread, contacted, replied, positive, bounced, unsubscribed, opens, clicks, emailLeads, waSent, waReceived, perDayRows] = await Promise.all([
        safe(db.count(`messages?${ws}&direction=eq.outbound${since("created_at")}`), 0),
        // Replies and unread count campaign conversations only, the same set the Unibox shows by default,
        // so the "1 unread" badge never links to an empty inbox (newsletters and other mail are left out).
        safe(db.count(`messages?${ws}&direction=eq.inbound&${CAMPAIGN_MAIL}${since("created_at")}`), 0),
        safe(db.count(`messages?${ws}&direction=eq.inbound&is_read=eq.false&${CAMPAIGN_MAIL}`), 0),
        safe(db.count(`campaign_leads?${ws}&sent_at=not.is.null${since("sent_at")}`), 0),
        safe(db.count(`campaign_leads?${ws}&replied_at=not.is.null${since("replied_at")}`), 0),
        safe(db.count(`campaign_leads?${ws}&crm_status=in.(${POSITIVE.join(",")})${since("updated_at")}`), 0),
        safe(db.count(`campaign_leads?${ws}&bounced_at=not.is.null${since("bounced_at")}`), 0),
        safe(db.count(`campaign_leads?${ws}&unsubscribed_at=not.is.null${since("unsubscribed_at")}`), 0),
        safe(db.count(`email_tracking_events?${ws}&event_type=eq.open&is_bot=eq.false${since("occurred_at")}`), 0),
        safe(db.count(`email_tracking_events?${ws}&event_type=eq.click&is_bot=eq.false${since("occurred_at")}`), 0),
        emailCampaigns.length
            ? safe(db.count(`campaign_leads?${ws}&campaign_id=in.(${[...emailCampaignIds].join(",")})`), 0)
            : Promise.resolve(0),
        safe(db.count(`channel_messages?${ws}&channel=eq.whatsapp&direction=eq.outbound${since("created_at")}`), 0),
        safe(db.count(`channel_messages?${ws}&channel=eq.whatsapp&direction=eq.inbound${since("created_at")}`), 0),
        perDay(ws, range),
    ]);

    const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 1000) / 10) : 0);
    return {
        email: {
            inboxes: {
                total: inboxes.length,
                active: inboxes.filter((i) => i.is_active !== false && i.connection_status !== "needs_reconnect").length,
                needsAttention: inboxes.filter((i) => i.connection_status === "needs_reconnect").length,
            },
            campaigns: { total: emailCampaigns.length, active: emailCampaigns.filter((c) => c.status === "active").length },
            leads: emailLeads,
            sent,
            replies,
            unreadReplies: unread,
            contacted,
            replied,
            positive,
            bounced,
            unsubscribed,
            opens,
            clicks,
            replyRate: pct(replied, contacted),
            bounceRate: pct(bounced, contacted),
            perDay: perDayRows,
        },
        whatsapp: { live: false, sent: waSent, received: waReceived },
    };
});

/** Emails sent and replies per day (reads only the timestamp + direction, at most 20k messages). */
async function perDay(ws: string, range: ServerRange) {
    const rows: { direction: string; created_at: string }[] = [];
    // the chart itself never reaches back further than 90 days, even on "All time"
    const filter = rangeFilter("created_at", { from: range.from ?? new Date(Date.now() - 90 * 86400000).toISOString(), to: range.to });
    for (let page = 0; page < 20; page++) {
        const chunk = await db
            .get<{ direction: string; created_at: string }[]>(`messages?${ws}${filter}&select=direction,created_at&order=created_at.asc&limit=1000&offset=${page * 1000}`)
            .catch(() => []);
        rows.push(...chunk);
        if (chunk.length < 1000) break;
    }
    const map = new Map<string, { day: string; sent: number; replies: number }>();
    for (const r of rows) {
        const day = r.created_at.slice(0, 10);
        const x = map.get(day) ?? { day, sent: 0, replies: 0 };
        if (r.direction === "inbound") x.replies++;
        else x.sent++;
        map.set(day, x);
    }
    return [...map.values()].sort((a, b) => a.day.localeCompare(b.day));
}
