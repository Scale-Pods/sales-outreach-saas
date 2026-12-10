import { HttpError, handle, requireRealWorkspace, requireSession } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { bucketUrlOnly } from "@/lib/voice/engine/config";
import { vapi, resolveVapiKey } from "@/lib/voice/vapi/server";

/** Recent calls from the tenant's Vapi account (transcript, recording, cost, ended reason). */
export const GET = handle(async (req) => {
    await requireSession();
    const ws = await requireRealWorkspace();
    const { searchParams } = new URL(req.url);
    const assistantId = searchParams.get("assistantId") || undefined;
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 50)));
    const list = await vapi<any[]>((await resolveVapiKey(req)), "/call", { query: { limit, assistantId } });
    // recordings are given as our bucket link, never Vapi's
    const stored = list.length
        ? await db.get<{ call_id: string; recording_url: string | null }[]>(`voice_calls?workspace_id=${eq(ws.workspaceId)}&call_id=in.(${list.map((c) => encodeURIComponent(c.id)).join(",")})&select=call_id,recording_url`).catch(() => [])
        : [];
    const bucket = new Map(stored.map((r) => [r.call_id, bucketUrlOnly(r.recording_url)]));
    return {
        calls: list.map((c) => {
            const started = c.startedAt ? new Date(c.startedAt).getTime() : null;
            const ended = c.endedAt ? new Date(c.endedAt).getTime() : null;
            return {
                id: c.id,
                assistantId: c.assistantId ?? null,
                phoneNumberId: c.phoneNumberId ?? null,
                type: c.type ?? null,
                status: c.status ?? null,
                customerNumber: c.customer?.number ?? null,
                customerName: c.customer?.name ?? null,
                startedAt: c.startedAt ?? c.createdAt ?? null,
                durationSeconds: started && ended ? Math.round((ended - started) / 1000) : null,
                endedReason: c.endedReason ?? null,
                cost: typeof c.cost === "number" ? c.cost : null,
                summary: c.analysis?.summary ?? null,
                transcript: c.artifact?.transcript ?? c.transcript ?? null,
                // no copy yet: the playback route makes one and redirects to it
                recordingUrl: bucket.get(c.id) ?? (bucket.has(c.id) && ended ? `/api/voice/recordings/${c.id}` : null),
            };
        }),
    };
});

/** Places an outbound call: assistant + Vapi phone number → customer. */
export const POST = handle(async (req) => {
    await requireSession();
    const { assistantId, phoneNumberId, customerNumber, customerName, variables } = await req.json().catch(() => ({}));
    const to = String(customerNumber || "").replace(/[^\d+]/g, "");
    if (!assistantId) throw new HttpError(400, "Choose an agent");
    if (!phoneNumberId) throw new HttpError(400, "Choose the number to call from");
    if (!/^\+\d{8,15}$/.test(to)) throw new HttpError(400, "Customer number must be in E.164 format, e.g. +14155550123");
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(variables && typeof variables === "object" ? variables : {})) if (typeof v === "string" && /^[a-zA-Z_]\w{0,40}$/.test(k)) vars[k] = v.slice(0, 500);
    if (customerName) vars.first_name ??= String(customerName).split(" ")[0];
    const call = await vapi<any>((await resolveVapiKey(req)), "/call", {
        method: "POST",
        body: {
            assistantId,
            phoneNumberId,
            customer: { number: to, ...(customerName ? { name: String(customerName).slice(0, 40) } : {}) },
            ...(Object.keys(vars).length ? { assistantOverrides: { variableValues: vars } } : {}),
        },
    });
    return { id: call.id, status: call.status ?? "queued" };
});
