import { db, eq } from "@/lib/supabase/admin";
import { isConcurrencyBlock, lowerDialnexaLines, recordVapiLines } from "./concurrency";
import { ENGINE_TIMING } from "./config";
import { applyPlanLimits } from "./plan-gate";
import { httpJson, logRun, mapLimit, reportEngineError } from "./shared";
import { dialnexaKey, dialnexaWallet, placeDialnexaCall } from "@/lib/voice/dialnexa/server";
import { isDialnexaAgent } from "@/lib/voice/stack";
import { getStack } from "@/lib/voice/profile";

/**
 * Call scheduler (was the n8n "call scheduler saas" workflow, every 10 s).
 *
 * voice_claim_due_calls (Supabase) returns the calls that are due right now across every
 * workspace and claims them atomically, already respecting: workspace on/paused, campaign active,
 * the campaign's days / hours / timezone, max concurrent calls (4), call order,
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
export function vapiCallBody(d: DueCall, sip = false) {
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
            // a Twilio setting: numbers on a SIP trunk (Maqsam) rely on the monitor's ring timeout instead
            ...(sip ? {} : { transportConfigurations: [{ provider: "twilio", timeout: Number(d.ring_timeout_seconds) || 16 }] }),
            monitorPlan: { listenEnabled: false, controlEnabled: true },
        },
    };
}

/** The lead's details, as the {{variables}} the agent's script uses. */
const variablesOf = (d: DueCall) => vapiCallBody(d).assistantOverrides.variableValues;

/** Below this the next call could fail halfway, so campaigns pause until the wallet is topped up. */
const MIN_BALANCE_INR = Number(process.env.DIALNEXA_MIN_BALANCE_INR) || 50;
const walletSeen = new Map<string, { at: number; balance: number | null }>();

/** The wallet, looked at once a minute per workspace. null = could not tell: never block calls on that. */
async function walletInr(workspaceId: string, key: string): Promise<number | null> {
    const hit = walletSeen.get(workspaceId);
    if (hit && Date.now() - hit.at < 60_000) return hit.balance;
    const balance = await dialnexaWallet(key).then((w) => (w ? w.balanceInr : null)).catch(() => null);
    walletSeen.set(workspaceId, { at: Date.now(), balance });
    return balance;
}

/** E-mails the team when a call could not be placed (same reason for the same workspace: once per 15 minutes). */
async function reportDialFailure(d: DueCall, provider: string, status: number, reason: string) {
    try {
        const ws = await db.get<{ name?: string }[]>(`workspaces?id=${eq(d.workspace_id)}&select=name&limit=1`).catch(() => []);
        const camp = d.campaign_id ? await db.get<{ name?: string }[]>(`campaigns?id=${eq(d.campaign_id)}&select=name&limit=1`).catch(() => []) : [];
        const text = reason.slice(0, 500);
        await reportEngineError(
            `Call failed · ${provider} · ${ws?.[0]?.name ?? d.workspace_id} · ${text.slice(0, 60)}`,
            new Error(`Workspace: ${ws?.[0]?.name ?? "—"} (${d.workspace_id})\nCampaign: ${camp?.[0]?.name ?? "—"}\nProvider: ${provider}\nCall number: ${d.call_no}\nAgent: ${d.assistant_id}\nPhone number id: ${d.phone_number_id || "—"}\nHTTP status: ${status || "network"}\n\n${text}`),
        );
    } catch {
        /* never break the scheduler */
    }
}

export async function placeDialnexa(d: DueCall): Promise<boolean> {
    const key = await dialnexaKey(d.workspace_id);
    const balance = key ? await walletInr(d.workspace_id, key) : null;
    if (balance !== null && balance < MIN_BALANCE_INR) {
        // not a failure of the lead: put the call back, and stop the campaigns so nothing keeps queuing against an empty wallet
        await db.update(`voice_call_attempts?id=${eq(d.attempt_id)}&status=eq.dialing`, { status: "scheduled", claimed_at: null, error: "Waiting: Dialnexa balance is low" });
        const paused = await db.update<unknown[]>(`campaigns?workspace_id=${eq(d.workspace_id)}&voice_enabled=is.true&status=eq.active`, { status: "paused" }).catch(() => []);
        if (paused?.length) await logRun({ workspace_id: d.workspace_id, workflow: "scheduler", event: "wallet_low", status: "error", summary: `Campaigns paused: your Dialnexa balance is ₹${Math.floor(balance)}. Add balance in Dialnexa, then resume your campaigns.`, details: { balance_inr: balance, minimum_inr: MIN_BALANCE_INR, provider: "dialnexa" } });
        return false;
    }
    const r = key
        ? await placeDialnexaCall(key, { agentId: d.assistant_id, phoneNumberId: d.phone_number_id || null, to: d.customer_phone, variables: variablesOf(d), notes: { sp_attempt_id: d.attempt_id } })
        : { ok: false as const, status: 401, reason: "Dialnexa is not connected" };
    if (r.ok) {
        await db.rpc("voice_mark_call_started", { p_attempt_id: d.attempt_id, p_call_id: r.callId, p_vapi_status: "queued" });
        await db.update(`voice_calls?call_id=eq.${encodeURIComponent(r.callId)}`, { assistant_id: d.assistant_id, phone_number_id: d.phone_number_id }).catch(() => undefined);
        await logRun({ workspace_id: d.workspace_id, workflow: "scheduler", event: "call_placed", status: "ok", call_id: r.callId, attempt_id: d.attempt_id, campaign_id: d.campaign_id, summary: `call_${d.call_no} to ${d.customer_name || d.customer_phone}`, details: { call_no: d.call_no, phone: d.customer_phone, assistant_id: d.assistant_id, phone_number_id: d.phone_number_id, provider: "dialnexa" } });
        return true;
    }
    // Dialnexa has no idempotency key: only a rate limit is safe to retry, anything else could ring twice
    const tooMany = isConcurrencyBlock(null, r.reason);
    if (tooMany) await lowerDialnexaLines(d.workspace_id);
    // Dialnexa itself refused for money: the lead did nothing wrong, so keep the call and stop the campaigns
    const noMoney = /insufficient|balance|wallet/i.test(r.reason);
    if (noMoney) {
        walletSeen.delete(d.workspace_id);
        const paused = await db.update<unknown[]>(`campaigns?workspace_id=${eq(d.workspace_id)}&voice_enabled=is.true&status=eq.active`, { status: "paused" }).catch(() => []);
        if (paused?.length) await logRun({ workspace_id: d.workspace_id, workflow: "scheduler", event: "wallet_low", status: "error", summary: "Campaigns paused: Dialnexa says the balance is too low. Add balance in Dialnexa, then resume your campaigns.", details: { provider: "dialnexa" } });
    }
    const requeue = r.status === 429 || tooMany || noMoney;
    await db.rpc("voice_fail_dial", { p_attempt_id: d.attempt_id, p_error: `Dialnexa ${r.status || "network"}: ${r.reason.slice(0, 900)}`, p_requeue: requeue });
    // a call that really failed (or a wallet that ran out) is e-mailed to the team straight away
    if (!requeue || noMoney) await reportDialFailure(d, "Dialnexa", r.status, r.reason);
    await logRun({ workspace_id: d.workspace_id, workflow: "scheduler", event: "dial_failed", status: "error", attempt_id: d.attempt_id, campaign_id: d.campaign_id, summary: `Dialnexa ${r.status || "network"}: ${r.reason.slice(0, 300)}`, details: { call_no: d.call_no, phone: d.customer_phone, http_status: r.status || null } });
    return false;
}

async function placeCall(d: DueCall): Promise<boolean> {
    if (isDialnexaAgent(d.assistant_id)) return placeDialnexa(d);
    const sip = (await getStack(d.workspace_id)) === "maqsam_vapi";
    const r = await httpJson("https://api.vapi.ai/call", {
        method: "POST",
        headers: { Authorization: `Bearer ${d.vapi_api_key ?? ""}` },
        body: vapiCallBody(d, sip),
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
    // network errors, rate limits, a full set of lines and Vapi outages are retried; other errors fail the attempt
    const retry = !r.status || r.status === 429 || r.status >= 500 || isConcurrencyBlock(body, reason);
    await db.rpc("voice_fail_dial", {
        p_attempt_id: d.attempt_id,
        p_error: `Vapi ${r.status || "network"}: ${String(JSON.stringify(reason)).slice(0, 900)}`,
        p_requeue: retry,
    });
    if (!retry) await reportDialFailure(d, sip ? "Vapi + Maqsam" : "Vapi + Twilio", r.status, String(typeof reason === "string" ? reason : JSON.stringify(reason)));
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
