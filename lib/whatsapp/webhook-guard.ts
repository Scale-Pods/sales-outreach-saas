import crypto from "node:crypto";

/** Max accepted raw body size for inbound Meta WhatsApp webhooks (512 KB). */
export const MAX_WHATSAPP_WEBHOOK_BYTES = 512 * 1024;

export const WHATSAPP_STATUS_RANK: Record<string, number> = {
    queued: 0,
    sent: 1,
    delivered: 2,
    read: 3,
    replied: 4,
    failed: 5,
    unsubscribed: 5,
};

/** Timing-safe comparison for Meta's GET hub.verify_token challenge. */
export function verifyTokenMatches(provided: string | null | undefined, expected: string | null | undefined): boolean {
    if (!provided || !expected) return false;
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
}

/** Checks either the Content-Length header or actual UTF-8 byte length against the cap. */
export function isWebhookPayloadTooLarge(
    contentLengthHeader: string | null | undefined,
    actualBytes?: number,
    maxBytes = MAX_WHATSAPP_WEBHOOK_BYTES,
): boolean {
    const headerNum = Number(contentLengthHeader || 0);
    if (Number.isFinite(headerNum) && headerNum > maxBytes) return true;
    if (typeof actualBytes === "number" && actualBytes > maxBytes) return true;
    return false;
}

/** Returns true only when `next` strictly advances past `current` in the delivery lifecycle. */
export function canAdvanceMessageStatus(current: string | null | undefined, next: string): boolean {
    if (!(next in WHATSAPP_STATUS_RANK)) return false;
    const currentRank = current && current in WHATSAPP_STATUS_RANK ? WHATSAPP_STATUS_RANK[current] : -1;
    return WHATSAPP_STATUS_RANK[next] > currentRank;
}

/**
 * Lists all known statuses strictly lower than `next` so DB updates can apply
 * an atomic `status=in.(...)` guard that prevents out-of-order/concurrent downgrades.
 */
export function lowerRankedStatuses(next: string): string[] {
    const targetRank = WHATSAPP_STATUS_RANK[next];
    if (targetRank === undefined) return [];
    return Object.entries(WHATSAPP_STATUS_RANK)
        .filter(([, rank]) => rank < targetRank)
        .map(([status]) => status);
}
