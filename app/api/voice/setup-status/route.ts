import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { getSetupStatus } from "@/lib/voice/setup/setup-status";

/**
 * The workspace's real setup state (see lib/voice/setup/setup-status.ts).
 *
 * The voice guide polls this every few seconds and the dashboard / Agent studio read it too; each read
 * calls the tenant's Vapi and Twilio accounts. Requests for the same workspace that arrive together
 * share one lookup, and a result is reused for a few seconds, so polling never piles up calls
 * (piled-up slow requests were what made the browser show connection resets). ?fresh=1 skips the reuse.
 */
const TTL_MS = 4_000;
const recent = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

export const GET = handle(async (req) => {
    const ws = (await requireRealWorkspace()).workspaceId;
    const fresh = new URL(req.url).searchParams.get("fresh") === "1";
    const hit = recent.get(ws);
    if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.value;
    // a fresh read must see what was just saved: it never joins a lookup that started before the save
    let p = fresh ? undefined : inflight.get(ws);
    if (!p) {
        p = getSetupStatus(ws)
            .then((value) => {
                recent.set(ws, { at: Date.now(), value });
                if (recent.size > 500) recent.delete(recent.keys().next().value as string);
                return value;
            })
            .finally(() => {
                if (inflight.get(ws) === p) inflight.delete(ws);
            });
        inflight.set(ws, p);
    }
    return p;
});
