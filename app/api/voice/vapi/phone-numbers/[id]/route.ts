import { HttpError, handle, requireSession, requireWorkspace } from "@/lib/platform/api";
import { assertDialnexaNumberAllowed, detachNumber, listDialnexaNumbers, requireDialnexaKey, useNumberFor } from "@/lib/voice/dialnexa/server";
import { isDialnexaNumber } from "@/lib/voice/stack";
import { vapi, resolveVapiKey } from "@/lib/voice/vapi/server";

const idOk = (id: string) => /^[a-zA-Z0-9_-]{8,64}$/.test(id);

/** Dialnexa numbers are bought and owned there, so "remove" only unlinks the agent. */
async function setDialnexaAgent(id: string, assistantId: string | null) {
    const { workspaceId } = await requireWorkspace();
    const key = await requireDialnexaKey(workspaceId);
    const numbers = await listDialnexaNumbers(key);
    if (assistantId) await useNumberFor(key, assistantId, await assertDialnexaNumberAllowed(workspaceId, numbers, id));
    else {
        const current = numbers.find((n) => n.id === id)?.assistantId;
        if (current) await detachNumber(key, current, id);
    }
    return { id, assistantId };
}

/** Attach (or detach with null) the assistant that answers / places calls on this number. */
export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
    await requireSession();
    const { id } = await ctx.params;
    if (!idOk(id)) throw new HttpError(400, "Invalid phone number id");
    const { assistantId } = await req.json().catch(() => ({}));
    if (isDialnexaNumber(id)) return setDialnexaAgent(id, assistantId || null);
    const updated = await vapi<any>((await resolveVapiKey(req)), `/phone-number/${id}`, { method: "PATCH", body: { assistantId: assistantId || null } });
    return { id: updated.id, assistantId: updated.assistantId ?? null };
});

export const DELETE = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
    await requireSession();
    const { id } = await ctx.params;
    if (!idOk(id)) throw new HttpError(400, "Invalid phone number id");
    if (isDialnexaNumber(id)) await setDialnexaAgent(id, null);
    else await vapi((await resolveVapiKey(req)), `/phone-number/${id}`, { method: "DELETE" });
    return { ok: true };
});
