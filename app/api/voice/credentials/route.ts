import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { twilio, vapi } from "@/lib/voice/vapi/server";
import { db, eq, supabaseConfigured } from "@/lib/supabase/admin";
import { connectDialnexa, disconnectDialnexa } from "@/lib/voice/dialnexa/server";
import { connectMaqsam, disconnectMaqsam } from "@/lib/voice/maqsam/server";

/**
 * Workspace keys, stored encrypted in Supabase Vault (voice_set_credential).
 * The scheduler / live-call fetcher in n8n read them from there.
 *   GET                          → which providers are connected (no secrets)
 *   POST { provider, values }    → verify with the provider, then save
 *   DELETE ?provider=vapi|twilio|dialnexa|maqsam → remove
 */
export const GET = handle(async () => {
    if (!supabaseConfigured()) return { configured: false, credentials: {} };
    const s = await requireRealWorkspace();
    const rows = await db.get<{ provider: string; status: string; public_meta: Record<string, unknown>; verified_at: string | null }[]>(
        `workspace_credentials?workspace_id=${eq(s.workspaceId)}&select=provider,status,public_meta,verified_at`,
    );
    return { configured: true, credentials: Object.fromEntries(rows.map((r) => [r.provider, r])) };
});

export const POST = handle(async (req) => {
    const s = await requireRealWorkspace();
    const { provider, values } = (await req.json().catch(() => ({}))) as { provider?: string; values?: Record<string, string> };

    if (provider === "vapi") {
        const apiKey = String(values?.apiKey || "").trim();
        if (apiKey.length < 10) throw new HttpError(400, "Paste your Vapi PRIVATE API key.");
        const [assistants, numbers] = await Promise.all([
            vapi<any[]>(apiKey, "/assistant", { query: { limit: 100 } }),
            vapi<any[]>(apiKey, "/phone-number", { query: { limit: 100 } }),
        ]);
        await db.rpc("voice_set_credential", {
            p_workspace_id: s.workspaceId,
            p_provider: "vapi",
            p_secret: { apiKey },
            p_meta: { assistants: assistants.length, phoneNumbers: numbers.length, last4: apiKey.slice(-4) },
        });
        return { ok: true, assistants: assistants.length, phoneNumbers: numbers.length };
    }

    if (provider === "twilio") {
        const accountSid = String(values?.accountSid || "").trim();
        const authToken = String(values?.authToken || "").trim();
        const account = await twilio<any>(accountSid, authToken, ".json");
        await db.rpc("voice_set_credential", {
            p_workspace_id: s.workspaceId,
            p_provider: "twilio",
            p_secret: { accountSid, authToken },
            p_meta: { accountType: account.type, friendlyName: account.friendly_name, sidLast4: accountSid.slice(-4) },
        });
        return { ok: true, type: account.type, friendlyName: account.friendly_name };
    }

    if (provider === "dialnexa") {
        const apiKey = String(values?.apiKey || "").trim();
        if (apiKey.length < 10) throw new HttpError(400, "Paste your Dialnexa API key (Dialnexa → Settings → API Keys).");
        return { ok: true, ...(await connectDialnexa(s.workspaceId, apiKey)) };
    }

    if (provider === "maqsam") {
        return { ok: true, ...(await connectMaqsam(s.workspaceId, (values ?? {}) as Parameters<typeof connectMaqsam>[1])) };
    }

    throw new HttpError(400, "provider must be vapi, twilio, dialnexa or maqsam");
});

export const DELETE = handle(async (req) => {
    const s = await requireRealWorkspace();
    const provider = new URL(req.url).searchParams.get("provider");
    if (provider === "dialnexa") return disconnectDialnexa(s.workspaceId).then(() => ({ ok: true }));
    if (provider === "maqsam") return disconnectMaqsam(s.workspaceId).then(() => ({ ok: true }));
    if (provider !== "vapi" && provider !== "twilio") throw new HttpError(400, "provider must be vapi, twilio, dialnexa or maqsam");
    await db.rpc("voice_delete_credential", { p_workspace_id: s.workspaceId, p_provider: provider });
    return { ok: true };
});
