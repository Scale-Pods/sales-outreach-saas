import { HttpError, handle, requireSession } from "@/lib/platform/api";
import { vapi, resolveVapiKey } from "@/lib/voice/vapi/server";

const idOk = (id: string) => /^[a-zA-Z0-9-]{8,64}$/.test(id);

/** Attach (or detach with null) the assistant that answers / places calls on this number. */
export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
    await requireSession();
    const { id } = await ctx.params;
    if (!idOk(id)) throw new HttpError(400, "Invalid phone number id");
    const { assistantId } = await req.json().catch(() => ({}));
    const updated = await vapi<any>((await resolveVapiKey(req)), `/phone-number/${id}`, { method: "PATCH", body: { assistantId: assistantId || null } });
    return { id: updated.id, assistantId: updated.assistantId ?? null };
});

export const DELETE = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
    await requireSession();
    const { id } = await ctx.params;
    if (!idOk(id)) throw new HttpError(400, "Invalid phone number id");
    await vapi((await resolveVapiKey(req)), `/phone-number/${id}`, { method: "DELETE" });
    return { ok: true };
});
