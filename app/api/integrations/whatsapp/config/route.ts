import { handle } from "@/lib/platform/api";
import { requireWhatsAppAccess } from "@/lib/whatsapp/auth";
import { metaConfig } from "@/lib/whatsapp/meta";

/** Public Meta settings for the Embedded Signup popup (the shared ScalePods Meta app). No secrets. */
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
    await requireWhatsAppAccess();
    const c = metaConfig();
    return {
        app_id: c.appId,
        config_id: c.configId,
        graph_version: c.graphVersion,
        is_configured: Boolean(c.appId && c.configId && c.appSecret && c.verifyToken),
        platform_line_configured: Boolean(c.systemUserToken && c.platformPhoneNumberId),
        // offer Meta's Marketing Messages API in the Connect pop-up; needs the Meta app onboarded to it first
        mm_api_signup: String(process.env.WHATSAPP_MM_API_SIGNUP || "").toLowerCase() === "on",
    };
});
