import { NextResponse, after } from "next/server";
import { normalizeVapiCall, processEndedCall } from "@/lib/voice/engine/call-events";
import { secretMatches, webhookSecret } from "@/lib/voice/engine/config";
import { answerInbound } from "@/lib/voice/campaigns/inbound";
import { UUID } from "@/lib/platform/api";

/**
 * Vapi server messages for every assistant deployed by ScalePods (server.url = this route,
 * ?ws=<workspace>, header x-scalepods-secret). end-of-call-report is answered at once and stored + analysed
 * in the background (Vapi never waits on the AI). assistant-request comes from a number with set incoming
 * hours and is answered with who picks up.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
    const secret = webhookSecret();
    if (secret && !secretMatches(req.headers.get("x-scalepods-secret"), secret)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const body = await req.json().catch(() => null);
    if (!body?.message) return NextResponse.json({ ok: true });
    const url = new URL(req.url);
    if (body.message.type === "assistant-request") {
        const ws = url.searchParams.get("ws") ?? "";
        const number = String(body.message.call?.phoneNumberId ?? body.message.phoneNumber?.id ?? "");
        if (!UUID.test(ws) || !number) return NextResponse.json({ error: "Sorry, we can't take your call right now." });
        return NextResponse.json(await answerInbound(ws, number));
    }
    const n = normalizeVapiCall({ body, query: { ws: url.searchParams.get("ws") } });
    if (n) after(() => processEndedCall(n));
    return NextResponse.json({ ok: true });
}
