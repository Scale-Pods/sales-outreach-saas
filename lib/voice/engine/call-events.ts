import { db, eq } from "@/lib/supabase/admin";
import { analyseCall } from "./call-analysis";
import { archiveRecording } from "./recording-archive";
import { enforceInboundAllowance } from "@/lib/voice/campaigns/inbound";
import { reportEngineError } from "./shared";

/**
 * Ended calls (was the first half of the n8n "Voice Call Sentiment" workflow).
 * Two ways in, same as before:
 *  - Vapi's end-of-call-report webhook  → /api/voice/engine/vapi-events
 *  - the live-call monitor              → for calls whose webhook never arrived
 * Both are safe to fire for the same call: storing is idempotent and analysed calls are skipped.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const firstUuid = (...vals: unknown[]) => (vals.find((v) => UUID.test(String(v || ""))) as string | undefined) || null;

export type NormalizedCall = {
    source: "webhook" | "fetcher";
    call_id: string;
    agent_name: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    direction: string | null;
    ended_reason: string | null;
    duration_seconds: number | null;
    transcript: string;
    /** voice_complete_call payload */
    store: Record<string, any>;
    /** temporary (presigned) recording link from Vapi, if the event carried one */
    recording_src: string | null;
};

/**
 * Maps Vapi's end-of-call-report (webhook) or a call object from the monitor onto the
 * voice_complete_call payload. Other Vapi server messages return null.
 */
export function normalizeVapiCall(j: { body?: any; call?: any; workspace_id?: string | null; attempt_id?: string | null; query?: Record<string, string | null> }): NormalizedCall | null {
    let msg: any = {};
    let call: any;
    let source: NormalizedCall["source"];
    if (j.body && j.body.message) {
        msg = j.body.message;
        if (msg.type !== "end-of-call-report") return null;
        call = msg.call || {};
        source = "webhook";
    } else if (j.call && j.call.id) {
        call = j.call;
        source = "fetcher";
    } else return null;
    if (!call.id) return null;

    const assistant = msg.assistant || call.assistant || {};
    const ov = call.assistantOverrides || {};
    const meta = { ...(assistant.metadata || {}), ...(ov.metadata || {}), ...(call.metadata || {}) };
    const vars = ov.variableValues || {};
    const art = msg.artifact || call.artifact || {};
    const rec = art.recording || {};

    const workspaceHint = firstUuid(j.workspace_id, meta.sp_workspace_id, j.query && j.query.ws);
    const attemptHint = firstUuid(j.attempt_id, meta.sp_attempt_id);
    const startedAt = msg.startedAt || call.startedAt || null;
    const endedAt = msg.endedAt || call.endedAt || null;
    let duration: number | null = msg.durationSeconds ?? null;
    if (duration == null && startedAt && endedAt) duration = Math.max(0, Math.round((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000));
    const transcript = String(art.transcript || msg.transcript || call.transcript || "").trim();
    const customerName = (call.customer && call.customer.name) || vars.name || vars.customerName || null;
    const customerPhone = (call.customer && call.customer.number) || null;
    const endedReason = msg.endedReason || call.endedReason || null;

    const store: Record<string, any> = {
        call_id: call.id,
        workspace_id: workspaceHint,
        attempt_id: attemptHint,
        vapi_status: "ended",
        ended_reason: endedReason,
        started_at: startedAt,
        ended_at: endedAt,
        duration_seconds: duration,
        cost_usd: msg.cost ?? call.cost ?? null,
        cost_breakdown: msg.costBreakdown || call.costBreakdown || null,
        assistant_id: call.assistantId || assistant.id || null,
        assistant_name: assistant.name || null,
        phone_number_id: call.phoneNumberId || null,
        direction: call.type || null,
        customer_phone: customerPhone,
        customer_name: customerName,
        transcript: transcript || null,
        messages: art.messages || msg.messages || null,
        summary: (msg.analysis && msg.analysis.summary) || (call.analysis && call.analysis.summary) || null,
        // recording_url is written only by archiveRecording (our bucket), never with Vapi's own link
    };
    if (!attemptHint) store.source = call.type === "inboundPhoneCall" ? "inbound" : call.type === "webCall" ? "test" : "manual";

    return {
        source,
        call_id: call.id,
        agent_name: assistant.name || null,
        customer_name: customerName,
        customer_phone: customerPhone,
        direction: call.type || null,
        ended_reason: endedReason,
        duration_seconds: duration,
        transcript,
        store,
        recording_src: art.presignedMonoUrl || (rec.mono && rec.mono.combinedUrl) || art.recordingUrl || msg.recordingUrl || call.recordingUrl || null,
    };
}

/** A voice_complete_call payload built from a Dialnexa call, as the shape the pipeline works with. */
export function fromDialnexa(store: Record<string, any>, recording: string | null = null): NormalizedCall {
    return {
        source: "webhook",
        call_id: store.call_id,
        agent_name: null,
        customer_name: store.customer_name ?? null,
        customer_phone: store.customer_phone ?? null,
        direction: store.direction ?? null,
        ended_reason: store.ended_reason ?? null,
        duration_seconds: store.duration_seconds ?? null,
        transcript: store.transcript || (store.summary ? `(No transcript received. Call summary: ${store.summary})` : ""),
        store,
        recording_src: recording,
    };
}

export type Runtime = {
    workspace_id: string;
    company: string | null;
    agent_id: string | null;
    agent_name: string | null;
    settings: Record<string, any>;
    vapi: { apiKey?: string } | null;
    llm: { apiKey?: string; provider?: string; model?: string } | null;
};

export const getRuntime = async (workspaceId: string, assistantId: string | null) => {
    const load = (id: string | null) => db.rpc<Runtime>("voice_get_runtime", { p_workspace_id: workspaceId, p_assistant_id: id });
    const rt = await load(assistantId || null);
    if (!assistantId || (rt as any)?.agent_id) return rt;
    // the inbound assistant of a "both" agent uses that agent's analysis settings too
    const own = await db
        .get<{ vapi_assistant_id: string | null }[]>(`voice_agents?workspace_id=${eq(workspaceId)}&config->>inboundAssistantId=${eq(assistantId)}&select=vapi_assistant_id&limit=1`)
        .catch(() => []);
    return own[0]?.vapi_assistant_id ? load(own[0].vapi_assistant_id) : rt;
};

export const getCallRow = async (callId: string) => (await db.get<any[]>(`voice_calls?call_id=${eq(callId)}&limit=1`))[0] ?? null;

/**
 * Store → (known workspace) → load settings + the call row → analysis and recording copy in parallel.
 * Never throws: errors are logged and reported.
 */
export async function processEndedCall(n: NormalizedCall): Promise<void> {
    let stored: { workspace_id?: string } | null = null;
    try {
        stored = await db.rpc("voice_complete_call", { p: n.store });
    } catch (e) {
        // unknown workspace (e.g. a call made outside ScalePods) → nothing more to do
        if (!/workspace unknown/i.test((e as Error).message)) await reportEngineError("call events: store call", e);
        return;
    }
    const ws = stored?.workspace_id;
    if (!ws) return;
    if (n.direction === "inboundPhoneCall") await enforceInboundAllowance(ws, n.store.phone_number_id ?? null);
    try {
        const rt = await getRuntime(ws, n.store.assistant_id);
        let row = await getCallRow(n.call_id);
        // copy the recording first: the analysis e-mails and webhooks it sends must carry the bucket link
        if (row && !row.recording_path && Number(row.duration_seconds || 0) > 0) {
            const copy = () => archiveRecording({ callId: n.call_id, workspaceId: ws, sourceUrl: n.recording_src, vapiKey: rt?.vapi?.apiKey });
            const copied = await copy()
                // Vapi can take a few seconds to publish the file
                .then(async (ok) => ok || (await new Promise((r) => setTimeout(r, 8000)), archiveRecording({ callId: n.call_id, workspaceId: ws, vapiKey: rt?.vapi?.apiKey })))
                .catch((e) => (reportEngineError("recording archive", e), false));
            if (copied) row = await getCallRow(n.call_id);
        }
        await analyseCall(n, rt, row ?? {}).catch((e) => reportEngineError("call analysis", e));
    } catch (e) {
        await reportEngineError("call events: settings", e);
    }
}
