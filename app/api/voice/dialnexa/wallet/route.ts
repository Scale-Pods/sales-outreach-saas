import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { dialnexaWallet, requireDialnexaKey } from "@/lib/voice/dialnexa/server";

/** The workspace's Dialnexa wallet balance, in rupees (read only: top-ups happen in Dialnexa). */
export const GET = handle(async () => {
    const s = await requireRealWorkspace();
    return { wallet: await dialnexaWallet(await requireDialnexaKey(s.workspaceId)) };
});
