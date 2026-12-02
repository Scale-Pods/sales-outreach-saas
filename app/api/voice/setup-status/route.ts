import { handle, requireRealWorkspace } from "@/lib/vapi/server";
import { getSetupStatus } from "@/lib/voice/setup-status";

/** The workspace's real setup state (see lib/voice/setup-status.ts). */
export const GET = handle(async () => getSetupStatus((await requireRealWorkspace()).workspaceId));
