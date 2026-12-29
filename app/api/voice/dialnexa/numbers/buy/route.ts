import { handle, requireRealWorkspace } from "@/lib/platform/api";
import { buyDialnexaNumber, requireDialnexaKey } from "@/lib/voice/dialnexa/server";

/** Buys one number in the workspace's own Dialnexa account (charged to its Dialnexa wallet). Needs approved KYC. */
export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const body = await req.json().catch(() => ({}));
    const key = await requireDialnexaKey(s.workspaceId);
    return buyDialnexaNumber(s.workspaceId, key, { phoneNumber: String(body?.phoneNumber ?? ""), countryISO: String(body?.countryISO ?? ""), providerId: body?.providerId ? String(body.providerId) : undefined });
});
