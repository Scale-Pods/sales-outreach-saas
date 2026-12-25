import { NextRequest, NextResponse } from 'next/server';
import { HttpError, requireSession } from "@/lib/platform/api";
import { enforceRateLimit } from "@/lib/email/rate-limit";
import { readBoundedJson } from "@/lib/email/security";


export async function POST(request: NextRequest) {
    // Not covered by proxy.ts (its matcher skips /api outside /api/email), so this
    // route must check the session itself.
    try {
        await requireSession();
    } catch (e) {
        const status = e instanceof HttpError ? e.status : 401;
        return NextResponse.json({ error: e instanceof Error ? e.message : 'Not signed in' }, { status });
    }
    const limited = enforceRateLimit({ namespace: 'scrappers', limit: 10, windowMs: 60_000, request: request });
    if (limited) return limited;
    try {
        const parsed = await readBoundedJson<Record<string, any>>(request, { input: {}, allowEmpty: false, maxBytes: 64 * 1024 });
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        
        const webhookUrl = process.env.LEADS_SCRAPPER_WEBHOOK_URL;
        if (!webhookUrl) {
            console.error("LEADS_SCRAPPER_WEBHOOK_URL is not defined in env variables");
            return NextResponse.json(
                { error: "Webhook URL is not configured in .env.local. Please set LEADS_SCRAPPER_WEBHOOK_URL." },
                { status: 400 }
            );
        }

        // The webhook address can hold a secret, so it is not written to the logs.
        const response = await fetch(webhookUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(30_000),
        });

        if (!response.ok) {
            const errorText = await response.text();
            console.error("Webhook responded with error:", response.status, errorText);
            return NextResponse.json(
                { error: "The lead search service did not accept the request. Please try again." },
                { status: response.status }
            );
        }

        let responseData;
        try {
            responseData = await response.json();
        } catch {
            responseData = { message: "Success (No JSON response)" };
        }

        return NextResponse.json(responseData);
    } catch (error: any) {
        console.error("Error triggering scrapper webhook:", error);
        return NextResponse.json(
            { error: "The lead search could not be started. Please try again." },
            { status: 500 }
        );
    }
}
