import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { cookies } from "next/headers";

const secret = new TextEncoder().encode(process.env.JWT_SECRET || "your-fallback-secret-change-this");

/**
 * Sends a test event to a user-supplied n8n webhook URL from the server,
 * so the browser doesn't hit CORS. Requires a signed-in session and only
 * allows public http(s) targets.
 */
export async function POST(req: Request) {
    const token = (await cookies()).get("auth_token")?.value;
    if (!token) return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 });
    try {
        await jwtVerify(token, secret);
    } catch {
        return NextResponse.json({ ok: false, error: "Session expired" }, { status: 401 });
    }

    const { url, channel, event, header, secret: headerValue } = await req.json().catch(() => ({}));
    let target: URL;
    try {
        target = new URL(url);
    } catch {
        return NextResponse.json({ ok: false, error: "Invalid URL" }, { status: 400 });
    }
    if (!["http:", "https:"].includes(target.protocol)) {
        return NextResponse.json({ ok: false, error: "Only http(s) URLs are allowed" }, { status: 400 });
    }
    const host = target.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host) || host === "[::1]") {
        return NextResponse.json({ ok: false, error: "Private network addresses are not allowed" }, { status: 400 });
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (typeof header === "string" && header && typeof headerValue === "string" && headerValue) headers[header] = headerValue;

    const started = Date.now();
    try {
        const res = await fetch(target, {
            method: "POST",
            headers,
            body: JSON.stringify({
                event: event ?? "test",
                channel,
                test: true,
                timestamp: new Date().toISOString(),
                data: { message: "Test event from ScalePods Sales OS" },
            }),
            signal: AbortSignal.timeout(10_000),
            redirect: "manual",
        });
        return NextResponse.json({ ok: res.ok, status: res.status, ms: Date.now() - started });
    } catch (e: any) {
        return NextResponse.json({ ok: false, error: e?.name === "TimeoutError" ? "Timed out after 10s" : "Request failed" });
    }
}
