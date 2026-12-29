import { z } from "zod";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { ENROL_LIMIT } from "@/lib/outreach/enrol";
import { previewLeads } from "@/lib/outreach/outreach";

/** POST { lead_ids } → how many have an email, a number or both, and how many are blocked or replied before. */
export const dynamic = "force-dynamic";

const Body = z.object({ lead_ids: z.array(z.string().uuid()).min(1).max(ENROL_LIMIT) });

export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Pick the leads.");
    return previewLeads(s.workspaceId, parsed.data.lead_ids);
});
