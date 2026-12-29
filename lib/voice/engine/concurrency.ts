import { db, eq } from "@/lib/supabase/admin";
import { logRun } from "./shared";

/**
 * Call lines. Vapi has no API to buy them, but its answer to a call carries the account's real limit
 * (subscriptionLimits). We remember it, and never run more calls at once than Vapi allows.
 */
export type VapiLines = { limit: number; remaining: number | null; at: string };

export const isConcurrencyBlock = (body: any, reason: unknown) => !!body?.subscriptionLimits?.concurrencyBlocked || /concurren|simultaneous|too many (active |concurrent |parallel )?calls/i.test(String(JSON.stringify(reason ?? "")));

/**
 * Dialnexa reports no line limit. If it turns calls away for being too many at once, halve what we run
 * (never below 1) so the queue stops hammering it; the customer can raise it again in Call lines.
 */
export async function lowerDialnexaLines(workspaceId: string): Promise<void> {
    try {
        const now = (await db.get<{ max_concurrent: number }[]>(`workspace_voice_settings?workspace_id=${eq(workspaceId)}&select=max_concurrent`))[0]?.max_concurrent ?? 4;
        const next = Math.max(1, Math.floor(now / 2));
        if (next >= now) return;
        await db.update(`workspace_voice_settings?workspace_id=${eq(workspaceId)}`, { max_concurrent: next });
        await logRun({ workspace_id: workspaceId, workflow: "scheduler", event: "lines_lowered", status: "warning", summary: `Dialnexa turned calls away for being too many at once, so calling was lowered from ${now} to ${next}. You can raise it again in Call lines.`, details: { from: now, to: next, provider: "dialnexa" } });
    } catch (e) {
        console.error("[voice] could not lower Dialnexa lines", e);
    }
}

export async function recordVapiLines(workspaceId: string, body: any): Promise<void> {
    const limit = Number(body?.subscriptionLimits?.concurrencyLimit);
    if (!Number.isInteger(limit) || limit < 1) return;
    try {
        const where = `workspace_credentials?workspace_id=${eq(workspaceId)}&provider=eq.vapi`;
        const meta = (await db.get<{ public_meta: Record<string, any> | null }[]>(`${where}&select=public_meta`))[0]?.public_meta ?? {};
        const seen = meta.lines as VapiLines | undefined;
        // one write an hour is enough unless the number changed
        if (!seen || seen.limit !== limit || Date.now() - Date.parse(seen.at) > 3600_000) {
            const remaining = Number(body.subscriptionLimits.remainingConcurrentCalls);
            await db.update(where, { public_meta: { ...meta, lines: { limit, remaining: Number.isFinite(remaining) ? remaining : null, at: new Date().toISOString() } } });
        }
        const lowered = await db.update<unknown[]>(`workspace_voice_settings?workspace_id=${eq(workspaceId)}&max_concurrent=gt.${limit}`, { max_concurrent: limit });
        if (lowered?.length) {
            await logRun({
                workspace_id: workspaceId,
                workflow: "scheduler",
                event: "lines_lowered",
                status: "warning",
                summary: `Vapi allows ${limit} calls at once, so calling was set to ${limit}. Buy more lines in Vapi to go higher.`,
                details: { vapi_limit: limit },
            });
        }
    } catch (e) {
        console.error("[voice] could not record Vapi call lines", e);
    }
}
