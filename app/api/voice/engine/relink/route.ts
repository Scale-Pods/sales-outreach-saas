import { NextResponse } from "next/server";
import { relinkAssistants } from "@/lib/voice/engine/assistant-links";
import { engineSecret, secretMatches } from "@/lib/voice/engine/config";

/**
 * One-time cutover: points every deployed Vapi assistant's webhook + knowledge tool at this app.
 * POST with  Authorization: Bearer <VOICE_ENGINE_SECRET>  (optional ?workspace=<id>).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
    const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!secretMatches(auth, engineSecret())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    try {
        return NextResponse.json(await relinkAssistants(new URL(req.url).searchParams.get("workspace") || undefined));
    } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 });
    }
}
