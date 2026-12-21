import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { logRun } from "@/lib/voice/engine/shared";
import { planFor } from "@/lib/platform/plan";
import { getStack } from "@/lib/voice/profile";
import { linesCeiling } from "@/lib/platform/plan-limits";
import { STACKS } from "@/lib/voice/stack";

/** Most lines the app will run for one workspace (the database allows 100). */
const MAX_LINES = 50;

/** { lines: calls at once now, vapi: what Vapi last reported for this account, or null } */
export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    const [settings, creds] = await Promise.all([
        db.get<{ max_concurrent: number }[]>(`workspace_voice_settings?workspace_id=${eq(s.workspaceId)}&select=max_concurrent`),
        db.get<{ public_meta: Record<string, any> | null }[]>(`workspace_credentials?workspace_id=${eq(s.workspaceId)}&provider=eq.vapi&select=public_meta`),
    ]);
    const stack = await getStack(s.workspaceId);
    const max = Math.min(MAX_LINES, linesCeiling((await planFor(s.workspaceId)).limits, stack));
    // Dialnexa has no line limit of its own: the plan's ceiling is the only one, and nothing is bought elsewhere
    return { lines: Math.min(settings[0]?.max_concurrent ?? 4, max), vapi: stack === "dialnexa" ? null : (creds[0]?.public_meta?.lines ?? null), max, stack, planSetsLimit: stack === "dialnexa" };
});

/**
 * PUT { lines, confirmed } — use more lines after buying them in Vapi (confirmed: true), or fewer at any time.
 * The engine checks Vapi's own limit on every call and lowers this again if the lines were not bought.
 */
export const PUT = handle(async (req) => {
    const s = await requireRealWorkspace();
    const b = (await req.json().catch(() => ({}))) as { lines?: number; confirmed?: boolean };
    const lines = Math.round(Number(b.lines));
    if (!Number.isFinite(lines) || lines < 1 || lines > MAX_LINES) throw new HttpError(400, `Choose between 1 and ${MAX_LINES} lines.`);
    const { limits } = await planFor(s.workspaceId);
    const stack = await getStack(s.workspaceId);
    const ceiling = linesCeiling(limits, stack);
    if (lines > ceiling) throw new HttpError(402, `The ${limits.name} plan runs ${ceiling} call(s) at the same time${stack === "dialnexa" ? " on Dialnexa" : ""}. Upgrade your plan in Billing to get more.`);
    await db.insert("workspace_voice_settings", { workspace_id: s.workspaceId }, { upsert: "workspace_id", ignoreDuplicates: true });
    const now = (await db.get<{ max_concurrent: number }[]>(`workspace_voice_settings?workspace_id=${eq(s.workspaceId)}&select=max_concurrent`))[0]?.max_concurrent ?? 4;
    // Vapi lines are bought on Vapi, so the customer confirms them; Dialnexa has none to buy
    if (stack !== "dialnexa" && lines > now && b.confirmed !== true) throw new HttpError(400, `Confirm that your ${STACKS[stack].voice} account has these lines.`);
    await db.update(`workspace_voice_settings?workspace_id=${eq(s.workspaceId)}`, { max_concurrent: lines });
    await logRun({
        workspace_id: s.workspaceId,
        workflow: "scheduler",
        event: "lines_changed",
        status: "ok",
        summary: `Calls at the same time set to ${lines} by ${s.email}`,
        details: { lines },
    });
    return { lines };
});
