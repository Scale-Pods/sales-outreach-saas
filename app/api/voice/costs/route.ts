import { handle, requireRealWorkspace, UUID } from "@/lib/platform/api";
import { readRange } from "@/lib/date-range";
import { voiceCosts } from "@/lib/voice/costs";

/** What calling cost this workspace: ?from=&to= | ?range=all (default last 7 days), ?agent=<id> for one agent. */
export const GET = handle(async (req) => {
    const s = await requireRealWorkspace();
    const q = new URL(req.url).searchParams;
    const agent = q.get("agent") ?? "";
    return voiceCosts(s.workspaceId, readRange(q), { agentId: UUID.test(agent) ? agent : undefined });
});
