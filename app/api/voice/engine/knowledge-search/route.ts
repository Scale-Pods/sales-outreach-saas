import { NextResponse } from "next/server";
import { answerToolCalls } from "@/lib/voice/engine/knowledge-search";
import { secretMatches, webhookSecret } from "@/lib/voice/engine/config";

/** The agent's search_knowledge_base tool: Vapi posts the question, we answer with the best passages. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
    const secret = webhookSecret();
    if (secret && !secretMatches(req.headers.get("x-scalepods-secret"), secret)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const url = new URL(req.url);
    const body = await req.json().catch(() => ({}));
    const q = (k: string) => url.searchParams.get(k);
    return NextResponse.json(await answerToolCalls(body, { ws: q("ws"), agent: q("agent"), t: q("t") }));
}
