import { NextResponse } from "next/server";
import { engineSecret, secretMatches } from "@/lib/voice/engine/config";
import { getVoiceHealth } from "@/lib/voice/engine/health";

/**
 * For an outside uptime monitor (so you hear about it even if the 5-second timer itself stops):
 * GET with  Authorization: Bearer <VOICE_ENGINE_SECRET>. 200 = healthy, 503 = engine down or a
 * workspace is stuck. Returns counts only, no tenant data.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
    const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!secretMatches(auth, engineSecret())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const h = await getVoiceHealth();
    const stuck = h.workspaces.filter((w) => w.state === "stuck").length;
    const ok = h.engine.ok && !stuck;
    return NextResponse.json({ ok, engineRunning: h.engine.ok, lastBeat: h.engine.lastBeat, stuckWorkspaces: stuck }, { status: ok ? 200 : 503 });
}
