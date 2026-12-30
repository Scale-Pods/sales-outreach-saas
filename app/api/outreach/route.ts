import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { enforcePersistentRateLimit } from "@/lib/email/rate-limit";
import { OutreachInput, createOutreach, listOutreaches } from "@/lib/outreach/outreach";
import { readInput } from "@/lib/validation/input";
import { plainIssue } from "@/lib/validation/limits";

/**
 * Outreach: one lead list over email and WhatsApp campaigns.
 *   GET  → this workspace's outreaches
 *   POST → a new draft, with its campaigns and leads. Nothing is sent until it is started.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    return { outreaches: await listOutreaches(s.workspaceId) };
});

export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const limited = await enforcePersistentRateLimit({
        namespace: "outreach_create",
        limit: 30,
        windowMs: 60_000,
        userId: s.userId,
        request: req as any,
    });
    if (limited) return limited;
    const body = await readInput(req, null, { names: { name: "Outreach name" }, limits: { name: 120 } });
    const parsed = OutreachInput.safeParse(body);
    if (!parsed.success) throw new HttpError(400, plainIssue(parsed.error, "Check the outreach details."));
    return createOutreach(s, parsed.data);
});
