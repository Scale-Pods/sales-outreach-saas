import { db } from "@/lib/supabase/admin";
import { isConcurrencyBlock, recordVapiLines } from "./concurrency";
import { ENGINE_TIMING } from "./config";
import { applyPlanLimits } from "./plan-gate";
import { httpJson, logRun, mapLimit, reportEngineError } from "./shared";

/**
 * Call scheduler (was the n8n "call scheduler saas" workflow, every 10 s).
 *
 * voice_claim_due_calls (Supabase) returns the calls that are due right now across every
 * workspace and claims them atomically, already respecting: workspace on/paused, campaign active,
 * the campaign's days / hours / timezone, max concurrent calls (4) + daily cap, call order,
 * stop rules and "contacted" leads. Several servers can run this at once: a row is only claimed once.
 * Each call is placed with the workspace's own Vapi key. Success → ringing; failure → retried or failed.
 */

type DueCall = {
    attempt_id: string;
    workspace_id: string;
    campaign_id: string | null;
    campaign_lead_id: string | null;
    lead_id: string | null;
    call_no: number;
    assistant_id: string;
    phone_number_id: string;
    customer_phone: string;
    customer_name: string | null;
    first_name: string | null;
    last_name: string | null;
    company: string | null;
    email: string | null;
    job_title: string | null;
    custom_fields: Record<string, unknown> | null;
    max_call_seconds: number | null;
    ring_timeout_seconds: number | null;
    vapi_api_key: string | null;
};

export async function runCallScheduler(): Promise<{ claimed: number; placed: number; failed: number }> {
    const due = await db.rpc<DueCall[]>("voice_claim_due_calls", { p_limit: ENGINE_TIMING.claimBatch });
    if (!Array.isArray(due) || !due.length) return { claimed: 0, placed: 0, failed: 0 };
    const allowed = await applyPlanLimits(due);
    const results = await mapLimit(allowed, ENGINE_TIMING.dialConcurrency, (d) =>
        placeCall(d).catch(async (e) => {
            await reportEngineError("scheduler: place call", e);
            return false;
        }),
    );
    const placed = results.filter(Boolean).length;
    return { claimed: due.length, placed, failed: allowed.length - placed };
}

/** The exact Vapi request the n8n "Place Vapi Call" node sent. */
export function vapiCallBody(d: DueCall) {
    return {
        assistantId: d.assistant_id,
        phoneNumberId: d.phone_number_id,
        customer: { number: d.customer_phone, name: (d.customer_name || "").slice(0, 40) || undefined },
        assistantOverrides: {
            variableValues: Object.assign({}, d.custom_fields || {}, {
                name: d.customer_name || "",
                first_name: d.first_name || "",
                last_name: d.last_name || "",
                company: d.company || "",
                email: d.email || "",
                job_title: d.job_title || "",
                call_no: d.call_no,
            }),
            metadata: {
                sp_workspace_id: d.workspace_id,
                sp_attempt_id: d.attempt_id,
                sp_campaign_id: d.campaign_id,
                sp_campaign_lead_id: d.campaign_lead_id,
                sp_lead_id: d.lead_id,
                sp_call_no: d.call_no,
            },
            maxDurationSeconds: d.max_call_seconds,
            transportConfigurations: [{ provider: "twilio", timeout: Number(d.ring_timeout_seconds) || 16 }],
            monitorPlan: { listenEnabled: false, controlEnabled: true },
        },
    };
}

async function placeCall(d: DueCall): Promise<boolean> {
    const r = await httpJson("https://api.vapi.ai/call", {
        method: "POST",
        headers: { Authorization: `Bearer ${d.vapi_api_key ?? ""}` },
        body: vapiCallBody(d),
        timeoutMs: 20_000,
    });
    const body = r.body && typeof r.body === "object" ? r.body : null;
    await recordVapiLines(d.workspace_id, body);

    if (r.status >= 200 && r.status < 300 && body?.id) {
        await db.rpc("voice_mark_call_started", { p_attempt_id: d.attempt_id, p_call_id: body.id, p_vapi_status: body.status || "queued" });
        await logRun({
            workspace_id: d.workspace_id,
            workflow: "scheduler",
            event: "call_placed",
            status: "ok",
            call_id: body.id,
            attempt_id: d.attempt_id,
            campaign_id: d.campaign_id,
            summary: `call_${d.call_no} to ${d.customer_name || d.customer_phone}`,
            details: { call_no: d.call_no, phone: d.customer_phone, assistant_id: d.assistant_id, phone_number_id: d.phone_number_id, vapi_status: body.status },
        });
        return true;
    }

    const reason = (body && (body.message || body.error)) || r.error || r.body || "unknown";
    await db.rpc("voice_fail_dial", {
        p_attempt_id: d.attempt_id,
        p_error: `Vapi ${r.status || "network"}: ${String(JSON.stringify(reason)).slice(0, 900)}`,
        // network errors, rate limits, a full set of lines and Vapi outages are retried; other errors fail the attempt
        p_requeue: !r.status || r.status === 429 || r.status >= 500 || isConcurrencyBlock(body, reason),
    });
    await logRun({
        workspace_id: d.workspace_id,
        workflow: "scheduler",
        event: "dial_failed",
        status: "error",
        attempt_id: d.attempt_id,
        campaign_id: d.campaign_id,
        summary: `Vapi ${r.status || "network"}: ${String(JSON.stringify((body && body.message) || (body && body.error) || "unknown")).slice(0, 300)}`,
        details: { call_no: d.call_no, phone: d.customer_phone, http_status: r.status || null },
    });
    return false;
}
