/**
 * Applies the plan to calls the database has just claimed, before they are dialled:
 * calls per lead, calls at the same time, and the call allowance. Calls that don't fit go back
 * to the queue; when the allowance is used up the workspace's campaigns are paused.
 */
import { db, eq } from "@/lib/supabase/admin";
import { callsUsed, planFor } from "@/lib/platform/plan";
import { linesCeiling } from "@/lib/platform/plan-limits";
import { getStack } from "@/lib/voice/profile";
import { logRun, reportEngineError } from "./shared";

type Claimed = { attempt_id: string; workspace_id: string; call_no: number };

const release = (attemptId: string, why: string) => db.update(`voice_call_attempts?id=${eq(attemptId)}&status=eq.dialing`, { status: "scheduled", claimed_at: null, error: why });

export async function applyPlanLimits<T extends Claimed>(due: T[]): Promise<T[]> {
    const byWorkspace = new Map<string, T[]>();
    for (const d of due) byWorkspace.set(d.workspace_id, [...(byWorkspace.get(d.workspace_id) ?? []), d]);

    const allowed: T[] = [];
    for (const [workspaceId, calls] of byWorkspace) {
        try {
            allowed.push(...(await gate(workspaceId, calls)));
        } catch (e) {
            // can't tell the plan right now: put the calls back and try again on a later pass
            await reportEngineError("scheduler: plan check", e);
            for (const d of calls) await release(d.attempt_id, "Waiting: could not check the plan").catch(() => undefined);
        }
    }
    return allowed;
}

async function gate<T extends Claimed>(workspaceId: string, calls: T[]): Promise<T[]> {
    const { limits } = await planFor(workspaceId);
    const ceiling = linesCeiling(limits, await getStack(workspaceId));
    const ws = `workspace_id=${eq(workspaceId)}`;
    let left = limits.calls < 0 ? Infinity : limits.calls - (await callsUsed(workspaceId, limits));
    if (left !== Infinity) {
        // other passes running at the same moment have claimed calls that aren't recorded yet: count them as used
        const claimedElsewhere = (await db.count(`voice_call_attempts?${ws}&status=eq.dialing`)) - calls.length;
        left -= Math.max(0, claimedElsewhere);
    }
    // calls already in progress, not counting the ones just claimed
    const busy = (await db.count(`voice_call_attempts?${ws}&status=in.(dialing,ringing,in_progress)&slot_released=is.false`)) - calls.length;
    let lines = Math.max(0, ceiling - Math.max(0, busy));

    const go: T[] = [];
    let ranOut = false;
    for (const d of calls) {
        if (d.call_no > limits.callsPerLead) {
            await db.update(`voice_call_attempts?id=${eq(d.attempt_id)}`, { status: "skipped", claimed_at: null, error: `The ${limits.name} plan allows ${limits.callsPerLead} call(s) per lead` });
        } else if (left <= 0) {
            ranOut = true;
            await release(d.attempt_id, `The ${limits.name} plan's calls are used up`);
        } else if (lines <= 0) {
            await release(d.attempt_id, "Waiting for a free line");
        } else {
            go.push(d);
            left--;
            lines--;
        }
    }
    // keeps the database from claiming more at once than the plan has
    await db.update(`workspace_voice_settings?${ws}&max_concurrent=gt.${ceiling}`, { max_concurrent: ceiling });
    if (ranOut) {
        await db.update(`campaigns?${ws}&voice_enabled=is.true&status=eq.active`, { status: "paused" });
        await logRun({ workspace_id: workspaceId, workflow: "scheduler", event: "plan_limit", status: "error", summary: `Campaigns paused: the ${limits.name} plan's ${limits.calls} calls are used up` });
    }
    return go;
}
