import { z } from "zod";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { deleteOutreach, outreachDetail, pauseOutreach, startOutreach } from "@/lib/outreach/outreach";

/**
 *   GET ?page=0                       → the outreach, its channels and a page of its leads
 *   PATCH { action: "start"|"pause" } → start or resume every channel, or pause everything
 *   DELETE                            → delete one that never started
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({ action: z.enum(["start", "pause"]) });

export const GET = handle(async (req, ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    const page = Math.max(0, Math.floor(Number(new URL(req.url).searchParams.get("page")) || 0));
    return outreachDetail(s.workspaceId, id, page);
});

export const PATCH = handle(async (req, ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Choose start or pause.");
    if (parsed.data.action === "pause") {
        await pauseOutreach(s, id);
        return { ok: true };
    }
    return startOutreach(s, id);
});

export const DELETE = handle(async (_req, ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    await deleteOutreach(s, id);
    return { ok: true };
});
