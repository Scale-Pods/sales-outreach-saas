/**
 * Maqsam (UAE) is the phone line, Vapi is the AI. Maqsam's REST API can only start calls for a human
 * agent sitting in their dialer, so AI calls go over a SIP trunk that Maqsam support turns on:
 *   Vapi credential "byo-sip-trunk" (Maqsam's SIP server) + Vapi number "byo-phone-number" (the DID).
 * The API keys are optional and only used to confirm the Maqsam account.
 */
import { isIPv4 } from "node:net";
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { assertCanAddNumber } from "@/lib/platform/plan";
import { storedCredential, vapi } from "@/lib/voice/vapi/server";

export type MaqsamInput = {
    sipServer: string;
    sipPort?: string | number;
    protocol?: string;
    username?: string;
    password?: string;
    phoneNumber: string;
    numberName?: string;
    accessKeyId?: string;
    accessSecret?: string;
    baseUrl?: string;
};

const PROTOCOLS = ["udp", "tcp", "tls", "tls/srtp"];
const HOST = /^(?=.{3,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);

/** Confirms the Maqsam API keys (GET /v2/who_am_i). */
export async function whoAmI(accessKeyId: string, accessSecret: string, baseUrl: string) {
    // only Maqsam's own domains: the keys are never sent anywhere else
    const base = baseUrl.replace(/^https?:\/\//i, "").replace(/^(api|portal)\./i, "").replace(/\/.*$/, "").toLowerCase() || "maqsam.com";
    if (!/(^|\.)maqsam\.com$/.test(base)) throw new HttpError(400, "The Maqsam domain must end with maqsam.com");
    let r: Response;
    try {
        r = await fetch(`https://api.${base}/v2/who_am_i`, {
            headers: { Authorization: `Basic ${Buffer.from(`${accessKeyId}:${accessSecret}`).toString("base64")}` },
            signal: AbortSignal.timeout(15_000),
            cache: "no-store",
        });
    } catch {
        throw new HttpError(502, `Could not reach api.${base}. Check the Maqsam domain.`);
    }
    const body: any = await r.json().catch(() => null);
    if (!r.ok || body?.result !== "success") throw new HttpError(400, "Maqsam rejected these API keys. Check Account Settings → API Credentials, and that Maqsam has enabled API access.");
    return { billingName: String(body?.message?.billingName ?? body?.billingName ?? ""), baseUrl: base };
}

/** Creates (or replaces) the SIP trunk and the number in Vapi, and saves the details. */
/**
 * Customers build and deploy their agents before the number exists, so those agents have no number yet. Once the line is
 * connected, every agent without a number gets it, and a deployed agent that answers calls becomes the one that picks up.
 */
async function attachToWaitingAgents(workspaceId: string, vapiKey: string, numberId: string) {
    // campaigns made before the number existed use it from now on
    await db.update(`campaigns?workspace_id=${eq(workspaceId)}&voice_phone_number_id=is.null`, { voice_phone_number_id: numberId }).catch(() => undefined);
    await db.update(`workspace_voice_settings?workspace_id=${eq(workspaceId)}&default_phone_number_id=is.null`, { default_phone_number_id: numberId }).catch(() => undefined);
    try {
        const agents = await db.get<{ id: string; vapi_assistant_id: string | null; config: any }[]>(`voice_agents?workspace_id=${eq(workspaceId)}&phone_number_id=is.null&select=id,vapi_assistant_id,config&order=created_at.asc`);
        if (!agents.length) return;
        await db.update(`voice_agents?workspace_id=${eq(workspaceId)}&phone_number_id=is.null`, { phone_number_id: numberId });
        await db.update(`workspace_voice_settings?workspace_id=${eq(workspaceId)}&default_phone_number_id=is.null`, { default_phone_number_id: numberId }).catch(() => undefined);
        const answering = agents.find((a) => a.vapi_assistant_id && a.config?.direction !== "outbound");
        if (answering) {
            const id = answering.config?.direction === "both" ? answering.config?.inboundAssistantId || answering.vapi_assistant_id : answering.vapi_assistant_id;
            await vapi(vapiKey, `/phone-number/${numberId}`, { method: "PATCH", body: { assistantId: id } }).catch(() => undefined);
        }
    } catch {
        /* the number is connected either way; the customer can still pick it in the agent */
    }
}

export async function connectMaqsam(workspaceId: string, v: MaqsamInput) {
    const vapiKey = (await storedCredential(workspaceId, "vapi"))?.apiKey;
    if (!vapiKey) throw new HttpError(400, "Connect your Vapi key first, then add Maqsam.");
    const previous = await storedCredential(workspaceId, "maqsam");

    const sipServer = clean(v.sipServer, 253).replace(/^sips?:/i, "").replace(/:\d+$/, "").toLowerCase();
    if (!isIPv4(sipServer) && !HOST.test(sipServer)) throw new HttpError(400, "Enter the SIP server Maqsam gave you (a host name or IP address).");
    const port = Number(v.sipPort || 5060);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(400, "The SIP port must be a number (usually 5060).");
    const protocol = PROTOCOLS.includes(clean(v.protocol)) ? clean(v.protocol) : "udp";
    const username = clean(v.username);
    const password = clean(v.password) || (previous?.username === username ? previous?.password || "" : "");
    if (username && !password) throw new HttpError(400, "Enter the SIP password for that user name.");
    const phoneNumber = clean(v.phoneNumber, 30).replace(/[\s()-]/g, "");
    if (!/^\+[1-9]\d{6,14}$/.test(phoneNumber)) throw new HttpError(400, "Enter your Maqsam number with the country code, for example +97141234567.");

    const accessKeyId = clean(v.accessKeyId);
    const accessSecret = clean(v.accessSecret) || (previous?.accessKeyId === accessKeyId ? previous?.accessSecret || "" : "");
    const account = accessKeyId && accessSecret ? await whoAmI(accessKeyId, accessSecret, clean(v.baseUrl)) : null;

    const numbers = await vapi<{ id: string }[]>(vapiKey, "/phone-number", { query: { limit: 100 } });
    const others = numbers.filter((n) => n.id !== previous?.vapiNumberId).length;
    await assertCanAddNumber(workspaceId, others);

    const credential = await vapi<{ id: string }>(vapiKey, "/credential", {
        method: "POST",
        body: {
            provider: "byo-sip-trunk",
            name: "Maqsam (ScalePods)",
            // Vapi accepts inbound only from an IP address; a host name can be used to call out
            gateways: [{ ip: sipServer, port, ...(isIPv4(sipServer) ? { netmask: 32, inboundEnabled: true } : { inboundEnabled: false }), outboundEnabled: true, outboundProtocol: protocol }],
            outboundLeadingPlusEnabled: true,
            ...(username ? { outboundAuthenticationPlan: { authUsername: username, authPassword: password } } : {}),
        },
    });

    let number: { id: string };
    try {
        number = await vapi<{ id: string }>(vapiKey, "/phone-number", {
            method: "POST",
            body: { provider: "byo-phone-number", name: clean(v.numberName, 40) || "Maqsam number", number: phoneNumber, numberE164CheckEnabled: false, credentialId: credential.id },
        });
    } catch (e) {
        await vapi(vapiKey, `/credential/${credential.id}`, { method: "DELETE" }).catch(() => undefined);
        throw e;
    }

    // the new trunk works: drop the old one (the number is re-created, so campaigns must use the new one)
    if (previous?.vapiNumberId) await vapi(vapiKey, `/phone-number/${previous.vapiNumberId}`, { method: "DELETE" }).catch(() => undefined);
    if (previous?.vapiCredentialId) await vapi(vapiKey, `/credential/${previous.vapiCredentialId}`, { method: "DELETE" }).catch(() => undefined);
    if (previous?.vapiNumberId) await db.update(`campaigns?workspace_id=eq.${workspaceId}&voice_phone_number_id=eq.${previous.vapiNumberId}`, { voice_phone_number_id: number.id }).catch(() => undefined);

    const inboundAddress = isIPv4(sipServer) ? `${phoneNumber}@${credential.id}.sip.vapi.ai` : null;
    await db.rpc("voice_set_credential", {
        p_workspace_id: workspaceId,
        p_provider: "maqsam",
        p_secret: { sipServer, sipPort: String(port), protocol, username, password, phoneNumber, accessKeyId: account ? accessKeyId : "", accessSecret: account ? accessSecret : "", baseUrl: account?.baseUrl ?? "", vapiCredentialId: credential.id, vapiNumberId: number.id },
        p_meta: { phoneNumber, sipServer, sipPort: port, protocol, username, inboundAddress, apiVerified: !!account, billingName: account?.billingName ?? null },
    });
    // read it back: the guide must never show a line as connected when it did not reach the vault
    if (!(await storedCredential(workspaceId, "maqsam"))?.vapiNumberId) throw new HttpError(500, "The line was created in Vapi but its details could not be saved. Ask ScalePods for help before trying again.");
    await attachToWaitingAgents(workspaceId, vapiKey, number.id);
    return { phoneNumber, inboundAddress, apiVerified: !!account };
}

export async function disconnectMaqsam(workspaceId: string) {
    const [c, key] = await Promise.all([storedCredential(workspaceId, "maqsam"), storedCredential(workspaceId, "vapi")]);
    if (key?.apiKey) {
        if (c?.vapiNumberId) await vapi(key.apiKey, `/phone-number/${c.vapiNumberId}`, { method: "DELETE" }).catch(() => undefined);
        if (c?.vapiCredentialId) await vapi(key.apiKey, `/credential/${c.vapiCredentialId}`, { method: "DELETE" }).catch(() => undefined);
    }
    await db.rpc("voice_delete_credential", { p_workspace_id: workspaceId, p_provider: "maqsam" });
}
