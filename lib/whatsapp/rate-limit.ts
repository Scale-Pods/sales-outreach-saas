import { NextRequest, NextResponse } from "next/server";
import { checkPersistentRateLimit, type RateLimitResult } from "@/lib/email/rate-limit";

export type WhatsAppRateLimitPolicy = {
    namespace: string;
    limit: number;
    windowMs: number;
};

/**
 * Named per-workspace rate limit policies for mutating, Meta API, and AI WhatsApp routes.
 * Reuses the persistent Postgres-backed limiter (with automatic in-memory fallback) from lib/email/rate-limit.ts.
 */
export const WA_RATE_LIMITS = {
    send: { namespace: "wa:send", limit: 60, windowMs: 60_000 },
    aiDraft: { namespace: "wa:ai_draft", limit: 20, windowMs: 60_000 },
    aiTest: { namespace: "wa:ai_test", limit: 10, windowMs: 60_000 },
    campaignCreate: { namespace: "wa:campaign_create", limit: 15, windowMs: 60_000 },
    campaignEnrol: { namespace: "wa:campaign_enrol", limit: 10, windowMs: 60_000 },
    templateMutate: { namespace: "wa:template_mutate", limit: 20, windowMs: 60_000 },
    templateRefresh: { namespace: "wa:template_refresh", limit: 10, windowMs: 60_000 },
    templateMedia: { namespace: "wa:template_media", limit: 15, windowMs: 60_000 },
    knowledgeUpload: { namespace: "wa:knowledge_upload", limit: 15, windowMs: 60_000 },
    chatMedia: { namespace: "wa:chat_media", limit: 30, windowMs: 60_000 },
    testSend: { namespace: "wa:test_send", limit: 10, windowMs: 60_000 },
    copyCheck: { namespace: "wa:copy_check", limit: 10, windowMs: 60_000 },
} as const satisfies Record<string, WhatsAppRateLimitPolicy>;

/** Pure formatter returning HTTP 429 with standard Retry-After and X-RateLimit-* headers. */
export function formatWhatsAppRateLimitResponse(res: RateLimitResult): NextResponse {
    const retryAfter = Math.max(1, Math.ceil(res.retryAfterSeconds || 1));
    return NextResponse.json(
        {
            success: false,
            code: "RATE_LIMITED",
            error: `Too many requests. Please try again in ${retryAfter}s.`,
            retry_after_seconds: retryAfter,
        },
        {
            status: 429,
            headers: {
                "Retry-After": String(retryAfter),
                "X-RateLimit-Limit": String(res.limit),
                "X-RateLimit-Remaining": String(res.remaining),
            },
        },
    );
}

/**
 * Enforces a persistent per-workspace rate limit on a WhatsApp route.
 * Returns a 429 NextResponse when exceeded, or null when allowed.
 */
export async function enforceWhatsAppRateLimit(
    policy: WhatsAppRateLimitPolicy,
    workspaceId: string,
    request?: Request,
): Promise<NextResponse | null> {
    const res = await checkPersistentRateLimit({
        namespace: policy.namespace,
        limit: policy.limit,
        windowMs: policy.windowMs,
        userId: `ws:${workspaceId}`,
        request: request as NextRequest | undefined,
    });
    if (res.allowed) return null;
    return formatWhatsAppRateLimitResponse(res);
}
