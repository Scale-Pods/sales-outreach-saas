import { storedCredential, twilio, vapi } from "@/lib/voice/vapi/server";
import { db, eq } from "@/lib/supabase/admin";
import { listVoiceNumbers } from "@/lib/voice/twilio/records";
import { listDialnexaNumbers } from "@/lib/voice/dialnexa/server";
import { getStack } from "@/lib/voice/profile";
import { isDialnexaAgent } from "@/lib/voice/stack";
import { getMaqsamRequest } from "@/lib/voice/maqsam/request";

/**
 * The workspace's real setup state, read from Supabase + the tenant's own Vapi / Twilio / Dialnexa accounts.
 * Drives the onboarding guide and the dashboard checklist (ticks happen automatically).
 *
 * Vapi billing (card, auto-reload) is NOT readable with a private API key — Vapi's /org and billing
 * endpoints answer 401 unless you are logged into the Vapi dashboard. The user confirms that step;
 * the confirmation is the workspace setting "voice.setup" (flags). Twilio's upgrade is detected.
 */
const num = (v: unknown) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

async function twilioBilling(sid: string, token: string) {
    const [acct, bal] = await Promise.all([twilio<any>(sid, token, ".json").catch(() => null), twilio<any>(sid, token, "/Balance.json").catch(() => null)]);
    return {
        type: (acct?.type as string | undefined) ?? null, // "Trial" | "Full" — Full means a card was added (account upgraded)
        upgraded: acct?.type ? acct.type === "Full" : null,
        balance: num(bal?.balance),
        currency: (bal?.currency as string | undefined) ?? null,
    };
}

export async function getSetupStatus(workspaceId: string) {
    const s = { workspaceId };
    const ws = eq(s.workspaceId);
    const [stack, dialnexaCred, maqsamCred, vapiCred, twilioCred, agents, campaigns, leads, flagsRow, aiRows, billingErrors, maqsamRequest] = await Promise.all([
        getStack(s.workspaceId),
        storedCredential(s.workspaceId, "dialnexa"),
        storedCredential(s.workspaceId, "maqsam"),
        storedCredential(s.workspaceId, "vapi"),
        storedCredential(s.workspaceId, "twilio"),
        db.get<{ vapi_assistant_id: string | null }[]>(`voice_agents?workspace_id=${ws}&select=vapi_assistant_id`).catch(() => []),
        db.get<{ id: string; status: string }[]>(`campaigns?workspace_id=${ws}&voice_enabled=is.true&select=id,status`).catch(() => []),
        // a plain count on the table: the lead-status view joins every call and can be slow enough to time out, which looked like "no leads"
        db.get<{ lead_id: string }[]>(`campaign_leads?workspace_id=${ws}&select=lead_id&limit=1`).catch(() => []),
        db.get<{ value: Record<string, boolean> }[]>(`workspace_settings?workspace_id=${ws}&key=eq.voice.setup&select=value`).catch(() => []),
        db.get<{ provider: string }[]>(`workspace_credentials?workspace_id=${ws}&provider=in.(anthropic,openai)&status=eq.connected&select=provider`).catch(() => []),
        // Vapi can't tell us about the card, but it does tell us when calls fail for money reasons
        db.get<{ error: string; updated_at: string }[]>(`voice_call_attempts?workspace_id=${ws}&error=not.is.null&updated_at=gte.${new Date(Date.now() - 3 * 86400_000).toISOString()}&select=error,updated_at&order=updated_at.desc&limit=50`).catch(() => []),
        getMaqsamRequest(s.workspaceId),
    ]);
    const dialnexa = stack === "dialnexa";
    const apiKey = dialnexa ? undefined : vapiCred?.apiKey;
    const hasTwilio = stack === "twilio_vapi" && !!(twilioCred?.accountSid && twilioCred?.authToken);
    const dialnexaNumbers = dialnexa && dialnexaCred?.apiKey ? await listDialnexaNumbers(dialnexaCred.apiKey).catch(() => []) : [];
    const [numbers, tw, twNumbers, bundles] = await Promise.all([
        apiKey ? vapi<any[]>(apiKey, "/phone-number", { query: { limit: 100 } }).catch(() => []) : [],
        hasTwilio ? twilioBilling(twilioCred!.accountSid, twilioCred!.authToken) : null,
        hasTwilio ? listVoiceNumbers(s.workspaceId, twilioCred!.accountSid, twilioCred!.authToken).catch(() => []) : [],
        db.get<{ status: string | null }[]>(`twilio_compliance_bundles?workspace_id=${ws}&select=status`).catch(() => []),
    ]);
    const inVapi = new Set((Array.isArray(numbers) ? numbers : []).map((n: any) => n.number));
    return {
        stack,
        dialnexa: { connected: !!dialnexaCred?.apiKey, numbers: dialnexaNumbers.length },
        maqsam: { connected: !!maqsamCred?.vapiNumberId, requested: !!maqsamRequest },
        vapi: { connected: !!apiKey },
        flags: flagsRow[0]?.value ?? {},
        aiKey: aiRows[0]?.provider ?? null,
        vapiBillingIssue: billingErrors.find((e) => /credit|balance|billing|payment|insufficient|wallet|funds|subscription/i.test(e.error)) ?? null,
        twilio: {
            connected: !!tw,
            ...(tw ?? {}),
            numbers: twNumbers.length,
            // bought on Twilio but not connected to Vapi yet (the guide offers to connect them)
            notInVapi: twNumbers.filter((n) => !inVapi.has(n.number)).map((n) => n.number),
            approvedBundles: bundles.filter((b) => /approved/.test(b.status ?? "")).length,
            pendingBundles: bundles.filter((b) => /review/.test(b.status ?? "")).length,
        },
        numbers: dialnexa ? dialnexaNumbers.length : Array.isArray(numbers) ? numbers.length : 0,
        agents: agents.length,
        deployed: agents.filter((a) => a.vapi_assistant_id && isDialnexaAgent(a.vapi_assistant_id) === dialnexa).length,
        campaigns: campaigns.length,
        liveCampaigns: campaigns.filter((c) => c.status === "active" || c.status === "running").length,
        hasLeads: leads.length > 0,
    };
}
