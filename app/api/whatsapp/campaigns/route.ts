import { HttpError, handle } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { CampaignInput, connectionPatch, enrolmentCounts, replaceSteps, saveCampaignNumber, validTimezone } from "@/lib/whatsapp/campaign-admin";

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
            `campaigns?workspace_id=${eq(s.workspaceId)}&channel=eq.whatsapp&select=*&order=created_at.desc`,
        );
    } catch (e) {
        if (missingColumn(e)) return { configured: false, message: MIGRATION, campaigns: [] };
        throw e;
    }
    if (!campaigns.length) return { configured: true, campaigns: [] };
    const ids = campaigns.map((c) => c.id);
    // why a campaign paused itself (a problem with the number, billing or a template)
    const problems = await Promise.all(
        ids.map((id) =>
            db
                .get<{ last_error: string | null; failure_category: string }[]>(
                    `campaign_leads?campaign_id=${eq(id)}&failure_category=in.(account,billing,template)&status=neq.failed&select=last_error,failure_category&order=updated_at.desc&limit=1`,
                )
                .then((r) => r[0] ?? null)
                .catch(() => null),
        ),
    );
    const [steps, counts] = await Promise.all([
        db.get<any[]>(
            `campaign_steps?campaign_id=in.(${ids.map(encodeURIComponent).join(",")})&select=campaign_id,step_order,delay_days,delay_hours,whatsapp_template,whatsapp_language,whatsapp_params&order=step_order.asc`,
        ),
        enrolmentCounts(ids),
    ]);
    return {
        configured: true,
        campaigns: campaigns.map((c, i) => ({
            ...c,
            steps: steps.filter((st) => st.campaign_id === c.id),
            counts: counts[c.id],
            problem: c.status === "paused" && problems[i] ? problems[i] : null,
        })),
    };
});

export const POST = handle(async (req) => {
    const s = await requireWhatsAppAccess();
    const parsed = CampaignInput.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || "Check the campaign details.");
    const c = parsed.data;
    if (!validTimezone(c.timezone)) throw new HttpError(400, "That time zone isn't recognised.");
    if (c.send_window_start >= c.send_window_end) throw new HttpError(400, "The sending hours must start before they end.");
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
    return { campaign: { ...created[0], ...numberPatch } };
});
