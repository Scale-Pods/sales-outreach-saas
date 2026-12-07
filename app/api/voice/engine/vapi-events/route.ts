import { NextResponse, after } from "next/server";
import { normalizeVapiCall, processEndedCall } from "@/lib/voice/engine/call-events";
import { secretMatches, webhookSecret } from "@/lib/voice/engine/config";

/**
 * Vapi server messages for every assistant deployed by ScalePods (server.url = this route,
 * ?ws=<workspace>, header x-scalepods-secret). Only end-of-call-report is used: it is answered
 * at once and stored + analysed in the background (Vapi never waits on the AI).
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
    const n = normalizeVapiCall({ body, query: { ws: url.searchParams.get("ws") } });
    if (n) after(() => processEndedCall(n));
    return NextResponse.json({ ok: true });
}
