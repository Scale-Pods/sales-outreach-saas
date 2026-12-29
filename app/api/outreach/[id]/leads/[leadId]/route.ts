import { z } from "zod";
import { HttpError, UUID, handle, requireRealWorkspace } from "@/lib/platform/api";
import { leadTimeline, setLeadPaused } from "@/lib/outreach/outreach";

/**
 *   GET             → every message to and from this lead, on both channels
 *   PATCH { paused } → pause or resume this one lead
 */
export const dynamic = "force-dynamic";

const Body = z.object({ paused: z.boolean() });

async function ids(ctx: any) {
    const { id, leadId } = await ctx.params;
    if (!UUID.test(id) || !UUID.test(leadId)) throw new HttpError(404, "That lead isn't in this outreach.");
    return { id, leadId };
}

export const GET = handle(async (_req, ctx) => {
    const s = await requireRealWorkspace();
    const { id, leadId } = await ids(ctx);
    return leadTimeline(s.workspaceId, id, leadId);
});

export const PATCH = handle(async (req, ctx) => {
    const s = await requireRealWorkspace();
    const { id, leadId } = await ids(ctx);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Choose pause or resume.");
    await setLeadPaused(s, id, leadId, parsed.data.paused);
    return { ok: true };
});
