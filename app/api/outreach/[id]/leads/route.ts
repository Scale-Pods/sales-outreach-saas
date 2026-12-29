import { z } from "zod";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { ENROL_LIMIT } from "@/lib/outreach/enrol";
import { addLeads } from "@/lib/outreach/outreach";

/** POST { lead_ids } → adds leads to every channel of the outreach. */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({ lead_ids: z.array(z.string().uuid()).min(1).max(ENROL_LIMIT) });

export const POST = handle(async (req, ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Pick the leads to add.");
    return addLeads(s, id, parsed.data.lead_ids);
});
