import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { createTicket } from "@/lib/support/server";
import { getStack } from "@/lib/voice/profile";
import { storedCredential } from "@/lib/voice/vapi/server";
import { getMaqsamRequest, maqsamRequestMessage, parseMaqsamRequest, saveMaqsamRequest } from "@/lib/voice/maqsam/request";

/** Whether this workspace has already asked for its Maqsam number. */
export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    return { request: await getMaqsamRequest(s.workspaceId) };
});

/** Sends the Maqsam number request to the ScalePods team (a support ticket) and remembers that it was sent. */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    if ((await getStack(s.workspaceId)) !== "maqsam_vapi") throw new HttpError(400, "This is only for the Gulf (Vapi + Maqsam) setup.");
    if (await storedCredential(s.workspaceId, "maqsam")) throw new HttpError(400, "Your Maqsam line is already connected.");
    const existing = await getMaqsamRequest(s.workspaceId);
    if (existing) throw new HttpError(409, `You already sent this request (ticket ${existing.ref}). Reply to our e-mail, or open a support ticket if something changed.`);

    const input = parseMaqsamRequest(await req.json().catch(() => ({})));
    const ticket = await createTicket(
        { workspaceId: s.workspaceId, userId: s.userId, email: s.email },
        { subject: `Maqsam number request: ${input.company}`, message: maqsamRequestMessage(input, { id: s.workspaceId }), category: "phone_numbers", priority: "normal", source: "guide", page: "/dashboard/voice/setup", guideStep: "maqsam-request" },
    );
    const record = { at: new Date().toISOString(), ticket: ticket.number, ref: ticket.ref, company: input.company, country: input.country, city: input.city, numberType: input.numberType, direction: input.direction };
    await saveMaqsamRequest(s.workspaceId, record);
    return { ok: true, request: record, emailed: ticket.emailed };
});
