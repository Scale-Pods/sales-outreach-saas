import { db } from "@/lib/supabase/admin";
import { ENGINE_TIMING } from "./config";
import { fromDialnexa, normalizeVapiCall, processEndedCall } from "./call-events";
import { dialnexaEnded, dialnexaKey, dialnexaStore, getDialnexaCall, postCallDataOn } from "@/lib/voice/dialnexa/server";
import { isDialnexaCall } from "@/lib/voice/stack";
import { httpJson, mapLimit, reportEngineError } from "./shared";
import { storedCredential } from "@/lib/voice/vapi/server";

/**
 * Live-call monitor (was the n8n "fetch live calls from vapi saas" workflow, every 5 s).
 * For each in-flight call it asks Vapi (with that workspace's key) for the status:
 *  - ended        → save it, free the concurrency slot, analyse it and copy the recording
 *  - not answered → Twilio stops ringing after the ring timeout and Vapi ends the call; safety net:
 *                   still ringing 45 s past the timeout → saved as no_answer + hung up
 *  - answered     → marked in_progress
 * The sweeper frees slots of calls that never reported back.
 */

type InFlight = { attempt_id: string; workspace_id: string; call_id: string; status: string; age_seconds: number; ring_timeout_seconds: number; vapi_api_key: string | null };

/** How slow follow-up work (AI analysis, recording copy) is run without blocking the 5 s loop. */
export type Defer = (job: () => Promise<unknown>) => void;
export const fireAndForget: Defer = (job) => void job().catch((e) => reportEngineError("background job", e));

export async function runCallMonitor(defer: Defer = fireAndForget): Promise<{ inflight: number; ended: number; noAnswer: number; live: number }> {
    const [inflight] = await Promise.all([
        db.rpc<InFlight[]>("voice_inflight_calls", {}),
        db.rpc("voice_sweep_stale_calls", {}).catch((e) => reportEngineError("monitor: sweep stale calls", e)),
    ]);
    const counts = { inflight: Array.isArray(inflight) ? inflight.length : 0, ended: 0, noAnswer: 0, live: 0 };
    if (!counts.inflight) return counts;

    await mapLimit(inflight, ENGINE_TIMING.monitorConcurrency, async (a) => {
        try {
            if (isDialnexaCall(a.call_id)) {
                if (await followDialnexa(a, defer)) counts.ended++;
                return;
            }
            const r = await httpJson(`https://api.vapi.ai/call/${encodeURIComponent(a.call_id)}`, { headers: { Authorization: `Bearer ${a.vapi_api_key ?? ""}` }, timeoutMs: 15_000 });
            const call = r.body && typeof r.body === "object" ? r.body : null;
            if (!call?.id || call.id !== a.call_id) return; // Vapi unreachable / not found → the sweeper handles it
            const action = decideAction(a, call);
            if (action === "ended") {
                counts.ended++;
                await db.rpc("voice_complete_call", { p: endedPayload(a, call) });
                const n = normalizeVapiCall({ call, workspace_id: a.workspace_id, attempt_id: a.attempt_id });
                if (n) defer(() => processEndedCall(n));
            } else if (action === "ring_timeout") {
                counts.noAnswer++;
                const ring = Number(a.ring_timeout_seconds || 16);
                await Promise.all([
                    db.rpc("voice_complete_call", {
                        p: {
                            call_id: a.call_id,
                            attempt_id: a.attempt_id,
                            workspace_id: a.workspace_id,
                            vapi_status: "ended",
                            ended_reason: "ring-timeout",
                            outcome_status: "no_answer",
                            ended_at: new Date().toISOString(),
                            sentiment: "no_answer",
                            analysis_status: "skipped",
                            note: `No answer - call ended automatically after ${ring} seconds of ringing.`,
                        },
                    }),
                    call.monitor?.controlUrl ? httpJson(call.monitor.controlUrl, { method: "POST", body: { type: "end-call" }, timeoutMs: 10_000 }) : Promise.resolve(),
                ]);
            } else if (action === "live") {
                counts.live++;
                await db.rpc("voice_mark_call_live", { p_call_id: a.call_id, p_vapi_status: call.status });
            }
        } catch (e) {
            await reportEngineError("monitor: in-flight call", e);
        }
    });
    return counts;
}

const lastAsked = new Map<string, number>();

/**
 * A Dialnexa call: the status is polled; the transcript only arrives by webhook. So an answered
 * call is closed here and analysed by the webhook (or, if that never comes, by the recovery pass).
 */
async function followDialnexa(a: InFlight, defer: Defer): Promise<boolean> {
    // Dialnexa allows 150 requests a minute per account: no need to ask every 5 seconds
    if (Date.now() - (lastAsked.get(a.call_id) ?? 0) < 14_000) return false;
    if (lastAsked.size > 5000) lastAsked.clear();
    lastAsked.set(a.call_id, Date.now());
    const key = await dialnexaKey(a.workspace_id);
    const call = key ? await getDialnexaCall(key, a.call_id) : null;
    if (!call || !dialnexaEnded(call)) return false; // a call that never ends is freed by the sweeper
    const store = dialnexaStore(call, { workspaceId: a.workspace_id, attemptId: a.attempt_id });
    const saved = await db.rpc<{ workspace_id?: string }>("voice_complete_call", { p: store });
    const webhook = !!(await storedCredential(a.workspace_id, "dialnexa"))?.webhookId;
    const n = fromDialnexa(store);
    // no webhook (no public address): analyse now with whatever Dialnexa gives us
    if (saved?.workspace_id && !webhook && (await postCallDataOn(a.workspace_id, call.agent_id))) defer(() => processEndedCall(n));
    return true;
}

function decideAction(a: InFlight, call: any): "ended" | "ring_timeout" | "live" | null {
    const st = call.status;
    const age = Number(a.age_seconds || 0);
    const ring = Number(a.ring_timeout_seconds || 16);
    if (st === "ended") return "ended";
    // Twilio itself stops ringing after the ring timeout and Vapi then ends the call as
    // "customer-did-not-answer". This is only a safety net for calls Vapi never ends: age counts
    // from when the call was placed, so allow time to connect.
    if (st === "ringing" && age >= ring + 45) return "ring_timeout";
    if ((st === "queued" || st === "scheduled") && age >= ring + 90) return "ring_timeout";
    if ((st === "in-progress" || st === "forwarding") && a.status === "ringing") return "live";
    return null;
}

/** The "Save Ended Call" payload (frees the slot right away; analysis follows). */
function endedPayload(a: InFlight, call: any) {
    const art = call.artifact || {};
    const duration = call.startedAt && call.endedAt ? Math.max(0, Math.round((new Date(call.endedAt).getTime() - new Date(call.startedAt).getTime()) / 1000)) : null;
    return {
        call_id: call.id,
        attempt_id: a.attempt_id,
        workspace_id: a.workspace_id,
        vapi_status: "ended",
        ended_reason: call.endedReason || null,
        started_at: call.startedAt || null,
        ended_at: call.endedAt || null,
        duration_seconds: duration,
        cost_usd: call.cost ?? null,
        cost_breakdown: call.costBreakdown || null,
        assistant_id: call.assistantId || null,
        phone_number_id: call.phoneNumberId || null,
        direction: call.type || null,
        customer_phone: (call.customer && call.customer.number) || null,
        transcript: art.transcript || call.transcript || null,
        messages: art.messages || null,
        summary: (call.analysis && call.analysis.summary) || call.summary || null,
    };
}
