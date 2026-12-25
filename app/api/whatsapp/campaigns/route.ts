import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { WA_RATE_LIMITS, enforceWhatsAppRateLimit } from "@/lib/whatsapp/rate-limit";
import { DEFAULT_CAMPAIGN_AI, campaignAiSettings, saveCampaignAi } from "@/lib/whatsapp/campaign-ai";
import { campaignSchedules, saveCampaignSchedule } from "@/lib/whatsapp/campaign-schedule";
import { CAMPAIGN_TIME } from "@/lib/whatsapp/country-hours";
import { sendingRules } from "@/lib/whatsapp/opt-in";
import { ratingOf } from "@/lib/whatsapp/protection";
import { defaultOf } from "@/lib/whatsapp/connections";
import { CampaignInput, connectionPatch, enrolmentCounts, replaceSteps, saveCampaignNumber, validTimezone } from "@/lib/whatsapp/campaign-admin";
import { readInput } from '@/lib/validation/input';
import { plainIssue } from '@/lib/validation/limits';

/**
 * WhatsApp campaigns (sequences of approved templates), on the shared campaigns tables.
 *   GET   → the workspace's WhatsApp campaigns with their steps and enrolment counts
 *   POST  { name, timezone, send_days, send_window_start, send_window_end, stop_on_reply, steps[] } → a draft
 */
export const dynamic = "force-dynamic";

const MIGRATION = "Run supabase/migrations/whatsapp/20261222_campaign_channel.sql in Supabase to turn on WhatsApp campaigns.";
const missingColumn = (e: any) => /channel|whatsapp_template|column/i.test(String(e?.message)) && /does not exist|PGRST|42703/i.test(`${e?.code} ${e?.message}`);

export const GET = handle(async () => {
    const s = await requireWhatsAppAccess();
    let campaigns: any[];
    try {
        campaigns = await db.get<any[]>(
            `campaigns?workspace_id=${eq(s.workspaceId)}&channel=eq.whatsapp&select=*&order=created_at.desc&limit=200`,
        );
    } catch (e) {
        if (missingColumn(e)) return { configured: false, message: MIGRATION, campaigns: [] };
        throw e;
    }
    if (!campaigns.length) return { configured: true, campaigns: [] };
    const ids = campaigns.map((c) => c.id);
    const pausedIds = campaigns.filter((c) => c.status === "paused").map((c) => c.id);

    // Single batched query for paused-campaign problems instead of 1 query per campaign (eliminates N+1).
    const problemsQuery = pausedIds.length
        ? db
              .get<{ campaign_id: string; last_error: string | null; failure_category: string }[]>(
                  `campaign_leads?campaign_id=in.(${pausedIds.map(encodeURIComponent).join(",")})&failure_category=in.(account,billing,template)&status=neq.failed&select=campaign_id,last_error,failure_category&order=updated_at.desc&limit=500`,
              )
              .catch(() => [])
        : Promise.resolve([]);

    const [ai, schedules, problemRows, steps, counts, numbers, rules] = await Promise.all([
        campaignAiSettings(s.workspaceId),
        campaignSchedules(s.workspaceId),
        problemsQuery,
        db.get<any[]>(
            `campaign_steps?campaign_id=in.(${ids.map(encodeURIComponent).join(",")})&select=*&order=step_order.asc`,
        ),
        enrolmentCounts(ids),
        db.get<{ id: string; status: string; quality_rating: string | null; is_default?: boolean | null }[]>(`whatsapp_connections?workspace_id=${eq(s.workspaceId)}&select=*&order=connected_at.desc`).catch(() => []),
        sendingRules(s.workspaceId).catch(() => null),
    ]);
    // a running campaign that is easing off because of its number's rating says so
    const ratingHold = (c: { status: string; whatsapp_connection_id?: string | null }) => {
        if (c.status !== "active" || !rules?.protectRating) return null;
        const number = c.whatsapp_connection_id ? numbers.find((n) => n.id === c.whatsapp_connection_id) : defaultOf(numbers);
        const rating = ratingOf(number?.quality_rating);
        return rating === "low" || rating === "medium" ? rating : null;
    };

    const problemByCampaign = new Map<string, { last_error: string | null; failure_category: string }>();
    for (const row of problemRows) {
        if (!problemByCampaign.has(row.campaign_id)) {
            problemByCampaign.set(row.campaign_id, {
                last_error: row.last_error,
                failure_category: row.failure_category,
            });
        }
    }

    return {
        configured: true,
        campaigns: campaigns.map((c) => ({
            ...c,
            steps: steps.filter((st) => st.campaign_id === c.id),
            counts: counts[c.id],
            ai: ai.get(c.id) ?? DEFAULT_CAMPAIGN_AI,
            schedule: schedules.get(c.id) ?? CAMPAIGN_TIME,
            problem: c.status === "paused" ? (problemByCampaign.get(c.id) ?? null) : null,
            rating_hold: ratingHold(c),
        })),
    };
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const limited = await enforceWhatsAppRateLimit(WA_RATE_LIMITS.campaignCreate, s.workspaceId, req);
    if (limited) return limited;
    const parsed = CampaignInput.safeParse(await readInput(req, null, { names: { name: 'Campaign name' } }));
    if (!parsed.success) throw new HttpError(400, plainIssue(parsed.error, "Check the campaign details."));
    const c = parsed.data;
    if (!validTimezone(c.timezone)) throw new HttpError(400, "That time zone isn't recognised.");
    if (c.send_window_start === c.send_window_end) throw new HttpError(400, "The sending hours can't start and end at the same time.");
    const numberPatch = await connectionPatch(s.workspaceId, c.connection_id);
    const now = new Date().toISOString();
    let created: any[];
    try {
        created = await db.insert<any[]>("campaigns", {
            workspace_id: s.workspaceId,
            created_by: s.userId,
            name: c.name,
            channel: "whatsapp",
            status: "draft",
            timezone: c.timezone,
            send_days: c.send_days,
            send_window_start: c.send_window_start,
            send_window_end: c.send_window_end,
            stop_on_reply: c.stop_on_reply,
            updated_at: now,
        });
    } catch (e) {
        if (missingColumn(e)) throw new HttpError(503, MIGRATION);
        throw e;
    }
    await replaceSteps(s.workspaceId, created[0].id, c.steps);
    await saveCampaignNumber(created[0].id, numberPatch);
    if (c.ai) await saveCampaignAi(s.workspaceId, created[0].id, c.ai, s.userId);
    if (c.schedule) await saveCampaignSchedule(s.workspaceId, created[0].id, c.schedule, s.userId);
    return { campaign: { ...created[0], ...numberPatch } };
});
