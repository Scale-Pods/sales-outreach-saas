import { z } from "zod";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { enforcePersistentRateLimit } from "@/lib/email/rate-limit";
import { ENROL_LIMIT, enrolIntoCampaign, enrolSummary, targetCampaign } from "@/lib/outreach/enrol";
import { readInput } from "@/lib/validation/input";

/** POST { campaign_id, lead_ids } → adds those leads to an email or WhatsApp campaign and says who was left out. */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({ campaign_id: z.string().uuid(), lead_ids: z.array(z.string().uuid()).min(1).max(ENROL_LIMIT) });

export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const limited = await enforcePersistentRateLimit({
        namespace: "outreach_enrol",
        limit: 20,
        windowMs: 60_000,
        userId: s.userId,
        request: req as any,
    });
    if (limited) return limited;
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Pick a campaign and the leads to add.");
    const campaign = await targetCampaign(s.workspaceId, parsed.data.campaign_id);
    const out = await enrolIntoCampaign(s.workspaceId, campaign, parsed.data.lead_ids);
    return { ...out, message: enrolSummary(out, campaign.channel), running: campaign.status === "active" };
});
