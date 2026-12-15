import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { getCampaign } from "@/lib/voice/campaigns/campaigns";
import { backfillSheet } from "@/lib/voice/sheets/sync";

export const maxDuration = 120;

/** "Update sheet with past calls": writes every lead's latest result into the sheet. */
export const POST = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
    const s = await requireRealWorkspace();
    const c = await getCampaign(s.workspaceId, (await ctx.params).id);
    if (!c.sheet_id || !c.sheet_writeback) throw new HttpError(400, "Turn on “Write call results to this sheet” and save first.");
    return backfillSheet(c);
});
