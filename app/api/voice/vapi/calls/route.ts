import { HttpError, handle, requireRealWorkspace, requireSession } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { bucketUrlOnly } from "@/lib/voice/engine/config";
import { vapi, resolveVapiKey } from "@/lib/voice/vapi/server";
import { assertCanTestCall } from "@/lib/platform/plan";
import { placeDialnexaCall, requireDialnexaKey } from "@/lib/voice/dialnexa/server";
import { getStack } from "@/lib/voice/profile";
import { isDialnexaAgent } from "@/lib/voice/stack";

/** Recent calls from the tenant's Vapi account (transcript, recording, cost, ended reason); Dialnexa calls come from our own log. */
export const GET = handle(async (req) => {
    await requireSession();
    const ws = await requireRealWorkspace();
    const { searchParams } = new URL(req.url);
    const assistantId = searchParams.get("assistantId") || undefined;
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 50)));
    if ((await getStack(ws.workspaceId)) === "dialnexa") return { calls: await loggedCalls(ws.workspaceId, assistantId, limit) };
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

async function loggedCalls(workspaceId: string, assistantId: string | undefined, limit: number) {
    const rows = await db.get<any[]>(
        `voice_calls?workspace_id=${eq(workspaceId)}${assistantId ? `&assistant_id=${eq(assistantId)}` : ""}&order=created_at.desc&limit=${limit}&select=call_id,assistant_id,phone_number_id,direction,status,customer_phone,customer_name,started_at,created_at,duration_seconds,ended_reason,cost_usd,summary,transcript,recording_url`,
    );
    return rows.map((c) => ({
        id: c.call_id,
        assistantId: c.assistant_id,
        phoneNumberId: c.phone_number_id,
        type: c.direction,
        status: c.status,
        customerNumber: c.customer_phone,
        customerName: c.customer_name,
        startedAt: c.started_at ?? c.created_at,
        durationSeconds: c.duration_seconds === null ? null : Math.round(Number(c.duration_seconds)),
        endedReason: c.ended_reason,
        cost: c.cost_usd === null ? null : Number(c.cost_usd),
        summary: c.summary,
        transcript: c.transcript,
        recordingUrl: bucketUrlOnly(c.recording_url) ?? (Number(c.duration_seconds) > 0 ? `/api/voice/recordings/${c.call_id}` : null),
    }));
}

/** Places an outbound call: assistant + phone number → customer. */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const { assistantId, phoneNumberId, customerNumber, customerName, variables } = await req.json().catch(() => ({}));
    const to = String(customerNumber || "").replace(/[^\d+]/g, "");
    if (!assistantId) throw new HttpError(400, "Choose an agent");
    if (!phoneNumberId) throw new HttpError(400, "Choose the number to call from");
    if (!/^\+\d{8,15}$/.test(to)) throw new HttpError(400, "Customer number must be in E.164 format, e.g. +14155550123");
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(variables && typeof variables === "object" ? variables : {})) if (typeof v === "string" && /^[a-zA-Z_]\w{0,40}$/.test(k)) vars[k] = v.slice(0, 500);
    if (customerName) vars.first_name ??= String(customerName).split(" ")[0];
    await assertCanTestCall(s.workspaceId);
    let call: { id: string; status?: string };
    if (isDialnexaAgent(assistantId)) {
        const r = await placeDialnexaCall(await requireDialnexaKey(s.workspaceId), { agentId: assistantId, phoneNumberId, to, variables: vars });
        if (!r.ok) throw new HttpError(400, `Dialnexa: ${r.reason}`);
        call = { id: r.callId };
    } else {
        call = await vapi<any>((await resolveVapiKey(req)), "/call", {
            method: "POST",
            body: {
                assistantId,
                phoneNumberId,
                customer: { number: to, ...(customerName ? { name: String(customerName).slice(0, 40) } : {}) },
                ...(Object.keys(vars).length ? { assistantOverrides: { variableValues: vars } } : {}),
            },
        });
    }
    // logged so it counts against the plan's test calls
    await db.insert("voice_calls", { call_id: call.id, workspace_id: s.workspaceId, source: "test", assistant_id: assistantId, phone_number_id: phoneNumberId, customer_phone: to, status: call.status ?? "queued" }, { upsert: "call_id", ignoreDuplicates: true }).catch(() => undefined);
    return { id: call.id, status: call.status ?? "queued" };
});
