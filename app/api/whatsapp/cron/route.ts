import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/email/supabase/admin";
import { acquireWorkerLock, releaseWorkerLock, type WorkerLock } from "@/lib/email/worker-lock";
import { recordOpsWorkerHeartbeat } from "@/lib/email/ops-telemetry";
import { runWhatsAppTick } from "@/lib/whatsapp/tick";
import { recordWhatsAppError } from "@/lib/whatsapp/error-tracking";

/**
 * WhatsApp's scheduled work (campaign sends, template approvals, number health). The email cron tick
 * runs it too; this address lets it run on its own schedule. Needs Authorization: Bearer CRON_SECRET.
 * Uses a dedicated owned lease and records heartbeats in `ops.worker_heartbeats` for dead-man monitoring.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const WHATSAPP_TICK_LOCK_KEY = "scalepods_whatsapp_tick";
const WHATSAPP_LOCK_TTL_SECONDS = Math.max(60, maxDuration + 30);

function isCronAuthorised(header: string | null, expectedSecret: string): boolean {
    const given = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!expectedSecret || !given) return false;
    const a = crypto.createHash("sha256").update(given, "utf8").digest();
    const b = crypto.createHash("sha256").update(expectedSecret, "utf8").digest();
    return crypto.timingSafeEqual(a, b);
}

async function run(req: Request) {
    const correlationId = req.headers.get("x-correlation-id") || crypto.randomUUID();
    const secret = (process.env.CRON_SECRET || "").trim();
    if (!secret) {
        return NextResponse.json(
            { ok: false, correlation_id: correlationId, error: "CRON_SECRET is not configured on server" },
            { status: 503, headers: { "x-correlation-id": correlationId } },
        );
    }
    if (!isCronAuthorised(req.headers.get("authorization"), secret)) {
        return NextResponse.json(
            { ok: false, correlation_id: correlationId, error: "Unauthorized" },
            { status: 401, headers: { "x-correlation-id": correlationId } },
        );
    }

    const startedAt = Date.now();
    const admin = createAdminClient();
    let lock: WorkerLock = { acquired: false, token: null };
    let status: "healthy" | "partial" | "error" = "healthy";

    try {
        lock = await acquireWorkerLock(admin, WHATSAPP_TICK_LOCK_KEY, WHATSAPP_LOCK_TTL_SECONDS);
        if (lock.error) {
            const cid = await recordWhatsAppError({
                source: "worker",
                route: "/api/whatsapp/cron#lock",
                correlationId,
                error: lock.error,
            });
            return NextResponse.json(
                { ok: false, error: "Lock acquisition failed.", correlation_id: cid },
                { status: 500, headers: { "x-correlation-id": cid } },
            );
        }
        if (!lock.acquired) {
            return NextResponse.json(
                {
                    ok: true,
                    status: "already_running",
                    skipped: true,
                    correlation_id: correlationId,
                    duration_ms: Date.now() - startedAt,
                },
                { headers: { "x-correlation-id": correlationId } },
            );
        }

        await recordOpsWorkerHeartbeat({
            workerName: "whatsapp_tick",
            status: "running",
            instanceId: "whatsapp-cron",
            metadata: { correlation_id: correlationId },
        });

        const result = await runWhatsAppTick({ deadlineMs: Date.now() + (maxDuration - 15) * 1000 });
        if (result.partial) status = "partial";
        return NextResponse.json(
            { ok: true, status, correlation_id: correlationId, duration_ms: Date.now() - startedAt, ...result },
            { headers: { "x-correlation-id": correlationId } },
        );
    } catch (e) {
        status = "error";
        const cid = await recordWhatsAppError({ source: "worker", route: "/api/whatsapp/cron", correlationId, error: e });
        return NextResponse.json(
            { ok: false, error: "WhatsApp tick failed.", correlation_id: cid },
            { status: 500, headers: { "x-correlation-id": cid } },
        );
    } finally {
        if (lock.acquired) {
            await releaseWorkerLock(admin, WHATSAPP_TICK_LOCK_KEY, lock).catch(() => undefined);
            await recordOpsWorkerHeartbeat({
                workerName: "whatsapp_tick",
                status,
                instanceId: "whatsapp-cron",
                metadata: { correlation_id: correlationId, duration_ms: Date.now() - startedAt },
            }).catch(() => undefined);
        }
    }
}

export const GET = run;
export const POST = run;
