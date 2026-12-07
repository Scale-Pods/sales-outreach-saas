import { handle, requireSession } from "@/lib/platform/api";
import { resolveVapiKey, vapi, voiceWebhook } from "@/lib/voice/vapi/server";

/** Verifies a Vapi private key and reports what the account already has. */
export const POST = handle(async (req) => {
    await requireSession();
    const key = await resolveVapiKey(req);
    const [assistants, numbers] = await Promise.all([
        vapi<any[]>(key, "/assistant", { query: { limit: 100 } }),
        vapi<any[]>(key, "/phone-number", { query: { limit: 100 } }),
    ]);
    return {
        ok: true,
        assistants: assistants.length,
        phoneNumbers: numbers.length,
        analysisWebhookConfigured: !!voiceWebhook.url,
    };
});
