import crypto from "node:crypto";
import { recordOpsErrorEvent } from "@/lib/email/ops-telemetry";
import { redactSecrets } from "@/lib/whatsapp/meta";

/** Short, searchable correlation id for WhatsApp error events and user-facing diagnostics. */
export function newCorrelationId(prefix = "wa"): string {
    return `${prefix}_${crypto.randomBytes(4).toString("hex")}`;
}

/** Recursively redacts credentials (Meta EAA tokens, Bearer headers, query secrets, ciphertext) from error metadata. */
export function redactMetaSecretsDeep(value: unknown, depth = 0): unknown {
    if (depth > 5) return "[truncated]";
    if (typeof value === "string") return redactSecrets(value);
    if (value === null || value === undefined || typeof value === "number" || typeof value === "boolean") return value;
    if (Array.isArray(value)) return value.slice(0, 20).map((item) => redactMetaSecretsDeep(item, depth + 1));
    if (typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            if (/token|secret|password|authorization|api_?key|pin/i.test(k)) {
                out[k] = "[redacted]";
            } else {
                out[k] = redactMetaSecretsDeep(v, depth + 1);
            }
        }
        return out;
    }
    return String(value);
}

export type WhatsAppErrorInput = {
    workspaceId?: string | null;
    userId?: string | null;
    source: "api" | "worker" | "client";
    route: string;
    statusCode?: number | null;
    errorCode?: string | null;
    error: unknown;
    correlationId?: string | null;
    metadata?: Record<string, unknown> | null;
};

/**
 * Records a WhatsApp failure into the shared `ops.error_events` table with secret redaction.
 * Non-blocking: telemetry failures are swallowed so user requests/webhooks never crash.
 */
export async function recordWhatsAppError(
    input: WhatsAppErrorInput,
    sink: typeof recordOpsErrorEvent = recordOpsErrorEvent,
): Promise<string> {
    const correlationId = input.correlationId || newCorrelationId("wa");
    const rawMsg =
        input.error instanceof Error
            ? input.error.message
            : typeof input.error === "string"
              ? input.error
              : String((input.error as any)?.message || input.error || "Unknown WhatsApp error");
    const safeMessage = redactSecrets(rawMsg).slice(0, 1200);
    const safeMetadata = redactMetaSecretsDeep({
        channel: "whatsapp",
        ...(input.metadata || {}),
    }) as Record<string, unknown>;

    try {
        await sink({
            workspaceId: input.workspaceId ?? null,
            userId: input.userId ?? null,
            source: input.source,
            route: input.route,
            statusCode: input.statusCode ?? null,
            errorCode: input.errorCode ?? ((input.error as any)?.code ? String((input.error as any).code) : null),
            message: safeMessage,
            correlationId,
            metadata: safeMetadata,
        });
    } catch {
        // Telemetry must never break the caller
    }
    return correlationId;
}
