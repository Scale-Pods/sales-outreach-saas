import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { getSetupStatus } from "@/lib/voice/setup/setup-status";

/** The workspace's real setup state (see lib/voice/setup-status.ts). */
export const GET = handle(async () => getSetupStatus((await requireRealWorkspace()).workspaceId));
