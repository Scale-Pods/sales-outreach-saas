import { z } from "zod";
import { HttpError, UUID, handle, requireRealWorkspace } from "@/lib/platform/api";
import { enforcePersistentRateLimit } from "@/lib/email/rate-limit";
import { leadDetails, updateLead } from "@/lib/leads/edit";
import { addLeads } from "@/lib/outreach/outreach";
import { readInput } from "@/lib/validation/input";

/**
 *   GET                                  → one lead's details, to edit
 *   PATCH { changes, outreach_id? }      → save them; in an outreach, a new address also joins its channel
 */
export const dynamic = "force-dynamic";

const text = z.string().max(2000);
const Body = z.object({
    changes: z.object({
        first_name: text.optional(),
        last_name: text.optional(),
        email: text.optional(),
        phone: text.optional(),
        company: text.optional(),
        job_title: text.optional(),
        website: text.optional(),
        extra: z.record(z.string().max(200), text).optional(),
    }),
    outreach_id: z.string().uuid().optional(),
});

async function leadId(ctx: any) {
    const { leadId: id } = await ctx.params;
    if (!UUID.test(id)) throw new HttpError(404, "That lead isn't in this workspace.");
    return id as string;
}

export const GET = handle(async (_req, ctx) => {
    const s = await requireRealWorkspace();
    return leadDetails(s.workspaceId, await leadId(ctx));
});

export const PATCH = handle(async (req, ctx) => {
    const s = await requireRealWorkspace();
    const limited = await enforcePersistentRateLimit({
        namespace: "outreach_lead_update",
        limit: 60,
        windowMs: 60_000,
        userId: s.userId,
        request: req as any,
    });
    if (limited) return limited;
    const id = await leadId(ctx);
    const parsed = Body.safeParse(await readInput(req, null));
    if (!parsed.success) throw new HttpError(400, "Check the details and try again.");
    const saved = await updateLead(s.workspaceId, id, parsed.data.changes);
    let joined: string[] = [];
    if (saved.addresses && parsed.data.outreach_id) {
        const out = await addLeads(s, parsed.data.outreach_id, [id]);
        joined = out.added.filter((a) => a.added > 0).map((a) => a.channel);
    }
    return { ok: true, joined };
});
