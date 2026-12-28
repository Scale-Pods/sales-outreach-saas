import { z } from "zod";
import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { RulesInput, deleteOutreach, outreachDetail, pauseOutreach, renameOutreach, startOutreach, updateRules } from "@/lib/outreach/outreach";

/**
 *   GET ?page=0                       → the outreach, its channels and a page of its leads
 *   PATCH { action: "start"|"pause", channel? } → start or resume, or pause; every channel or just one
 *   PATCH { action: "rules", daily_limit, whatsapp_if_email_unopened, whatsapp_start_day? }
 *   PATCH { action: "rename", name }  → rename it
 *   DELETE                            → delete one that never started
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.union([
    z.object({ action: z.enum(["start", "pause"]), channel: z.enum(["email", "whatsapp"]).optional() }),
    RulesInput.extend({ action: z.literal("rules") }),
    z.object({ action: z.literal("rename"), name: z.string().trim().min(1).max(120) }),
]);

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
    if (parsed.data.action === "rules") return updateRules(s, id, parsed.data);
    if (parsed.data.action === "rename") return renameOutreach(s, id, parsed.data.name);
    if (parsed.data.action === "pause") {
        await pauseOutreach(s, id, parsed.data.channel);
        return { ok: true };
    }
    return startOutreach(s, id, parsed.data.channel);
});

export const DELETE = handle(async (_req, ctx) => {
    const s = await requireRealWorkspace();
    const { id } = await ctx.params;
    await deleteOutreach(s, id);
    return { ok: true };
});
