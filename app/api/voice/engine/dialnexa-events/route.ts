import { NextResponse, after } from "next/server";
import { createHmac } from "node:crypto";
import { fromDialnexa, getCallRow, processEndedCall } from "@/lib/voice/engine/call-events";
import { secretMatches } from "@/lib/voice/engine/config";
import { dialnexaStore, getDialnexaCall, postCallDataOn } from "@/lib/voice/dialnexa/server";
import { storedCredential } from "@/lib/voice/vapi/server";
import { db } from "@/lib/supabase/admin";
import { UUID } from "@/lib/platform/api";

/**
 * Dialnexa's call.completed webhook (registered when a workspace connects its API key). It is the
 * only place the transcript comes from. Signed with that workspace's own secret; answered at once
 * and analysed in the background.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** The answers Dialnexa pulled out of the call ("key: value"), used when it wrote no summary. */
const extractedText = (d: unknown) =>
    d && typeof d === "object" ? Object.entries(d as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("; ").slice(0, 600) : "";

export async function POST(req: Request) {
    const ws = new URL(req.url).searchParams.get("ws") ?? "";
    const raw = await req.text();
    const cred = UUID.test(ws) ? await storedCredential(ws, "dialnexa") : null;
    const expected = cred?.webhookSecret ? `sha256=${createHmac("sha256", cred.webhookSecret).update(raw).digest("hex")}` : "";
    if (!cred?.apiKey || !expected || !secretMatches(req.headers.get("x-nexa-signature"), expected)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

    let p: any = null;
    try {
        p = JSON.parse(raw);
    } catch {
        /* handled below */
    }
    if (!p?.call_id) return NextResponse.json({ ok: true });
    const callId = String(p.call_id).startsWith("call_") ? String(p.call_id) : `call_${p.call_id}`;

    after(async () => {
        // the call record has the numbers, times, cost and recording; the webhook has the transcript
        const call = (await getDialnexaCall(cred.apiKey!, callId)) ?? { id: callId, status: p.status, duration: p.duration, agent_id: p.agent_id, billing: p.billing };
        const row = await getCallRow(callId);
        if (row && row.workspace_id !== ws) return;
        const store: Record<string, any> = dialnexaStore(
            { ...call, id: callId },
            { workspaceId: ws, attemptId: row?.attempt_id ?? null, transcript: p.transcript, summary: p.summary || extractedText(p.extracted_data), customerName: row?.customer_name ?? null },
        );
        if (call.call_direction === "inbound" && !row) store.source = "inbound";
        // an agent whose post-call data was switched off keeps the call record (time, cost, outcome) but gets no transcript or analysis
        if (!(await postCallDataOn(ws, call.agent_id ?? p.agent_id))) {
            await db.rpc("voice_complete_call", { p: { ...store, transcript: null, messages: null, summary: null, analysis_status: "skipped" } });
            return;
        }
        await processEndedCall(fromDialnexa(store, call.recording_sas_url ?? null));
    });
    return NextResponse.json({ ok: true });
}
