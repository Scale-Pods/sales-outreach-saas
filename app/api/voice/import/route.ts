import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { jwtVerify } from "jose";
import { HttpError, requireRealWorkspace } from "@/lib/platform/api";
import { assertFeature } from "@/lib/platform/plan";

const secret = new TextEncoder().encode(process.env.JWT_SECRET || "your-fallback-secret-change-this");

type RemoteAgent = { id: string; name: string; voice?: string; model?: string; firstMessage?: string; systemPrompt?: string };

/**
 * Lists agents from an external voice platform using the user's API key.
 * Vapi is fetched live; Sarvam and DialNexa return `manual: true` so the UI
 * asks for the agent ID until their list endpoints are wired.
 */
export async function POST(req: Request) {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    try {
        await jwtVerify(token, secret);
    } catch {
        return NextResponse.json({ error: "Session expired" }, { status: 401 });
    }

    try {
        await assertFeature((await requireRealWorkspace()).workspaceId, "integrations", "Importing agents");
    } catch (e) {
        if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
        throw e;
    }

    const { provider, apiKey } = await req.json().catch(() => ({}));
    if (typeof apiKey !== "string" || apiKey.length < 8) return NextResponse.json({ error: "Missing API key" }, { status: 400 });

    if (provider === "vapi") {
        try {
            const res = await fetch("https://api.vapi.ai/assistant?limit=100", {
                headers: { Authorization: `Bearer ${apiKey}` },
                signal: AbortSignal.timeout(12_000),
            });
            if (res.status === 401 || res.status === 403) return NextResponse.json({ error: "Vapi rejected the API key. Use the Private key." }, { status: 400 });
            if (!res.ok) return NextResponse.json({ error: `Vapi returned ${res.status}` }, { status: 502 });
            const list = (await res.json()) as any[];
            const agents: RemoteAgent[] = list.map((a) => ({
                id: a.id,
                name: a.name || "Unnamed assistant",
                voice: a.voice ? `${a.voice.provider ?? ""} ${a.voice.voiceId ?? ""}`.trim() : undefined,
                model: a.model ? `${a.model.provider ?? ""} ${a.model.model ?? ""}`.trim() : undefined,
                firstMessage: a.firstMessage,
                systemPrompt: a.model?.messages?.find((m: any) => m.role === "system")?.content,
            }));
            return NextResponse.json({ agents });
        } catch {
            return NextResponse.json({ error: "Could not reach Vapi" }, { status: 502 });
        }
    }

    if (provider === "sarvam" || provider === "dialnexa") {
        return NextResponse.json({ agents: [], manual: true });
    }

    return NextResponse.json({ error: "Unsupported provider" }, { status: 400 });
}
