import { NextResponse, after } from "next/server";
import { runVoiceEngineTick } from "@/lib/voice/engine";
import { engineSecret, secretMatches } from "@/lib/voice/engine/config";

/**
 * One engine pass: scheduler + live-call monitor (+ recovery once a minute).
 * For hosting without a long-running server (e.g. serverless): call this every 5 s from a cron,
 * such as Supabase pg_cron + pg_net, with  Authorization: Bearer <VOICE_ENGINE_SECRET>.
 * Not needed when VOICE_ENGINE_WORKER=on (the server runs the loops itself).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function tick(req: Request) {
    const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!secretMatches(auth, engineSecret())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const result = await runVoiceEngineTick({ defer: (job) => after(job) });
    return NextResponse.json({ ok: true, ...result });
}
export const POST = tick;
export const GET = tick;
