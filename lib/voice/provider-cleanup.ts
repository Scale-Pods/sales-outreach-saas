import { db, eq } from "@/lib/supabase/admin";
import { deleteDialnexaAgent, dialnexaKey } from "@/lib/voice/dialnexa/server";
import { isDialnexaAgent } from "@/lib/voice/stack";
import { listVoiceNumbers } from "@/lib/voice/twilio/records";
import { storedCredential, twilio, vapi } from "@/lib/voice/vapi/server";

/**
 * Clears what ScalePods put into the customer's own provider accounts, so nothing is left there:
 * the agents it created (Vapi assistants, Dialnexa agents), every phone number entry in Vapi, and
 * the Twilio numbers that were connected to Vapi (given back to Twilio, which ends their rental).
 * Dialnexa has no way to release a bought number through its API: those stay in the Dialnexa account.
 * Every step runs on its own; what could not be done is listed so the customer can finish it by hand.
 * Run it before the saved keys are erased.
 */
export type ProviderCleanup = { agentsRemoved: number; vapiNumbersRemoved: number; twilioNumbersReleased: number; notes: string[] };

export async function cleanProviderAccounts(workspaceId: string): Promise<ProviderCleanup> {
    const out: ProviderCleanup = { agentsRemoved: 0, vapiNumbersRemoved: 0, twilioNumbersReleased: 0, notes: [] };

    // every agent id ScalePods created for this workspace
    const rows = await db.get<{ vapi_assistant_id: string | null; config: { inboundAssistantId?: string | null } | null }[]>(`voice_agents?workspace_id=${eq(workspaceId)}&select=vapi_assistant_id,config`).catch(() => []);
    const ids = new Set<string>();
    for (const r of rows) for (const id of [r.vapi_assistant_id, r.config?.inboundAssistantId]) if (id) ids.add(id);
    const dialnexaIds = [...ids].filter((id) => isDialnexaAgent(id));
    const vapiIds = [...ids].filter((id) => !isDialnexaAgent(id));

    const dKey = await dialnexaKey(workspaceId).catch(() => null);
    if (dialnexaIds.length) {
        if (!dKey) out.notes.push("Dialnexa agents were not removed: the Dialnexa key is not saved.");
        else for (const id of dialnexaIds) await deleteDialnexaAgent(dKey, id).then(() => out.agentsRemoved++).catch(() => out.notes.push(`Dialnexa agent ${id} could not be deleted. Remove it in Dialnexa → Agents.`));
    }
    if (dKey) out.notes.push("Numbers bought in Dialnexa stay in your Dialnexa account (Dialnexa has no way to release them from here). Release them in Dialnexa → Phone Numbers if you want them gone.");

    const vKey = (await storedCredential(workspaceId, "vapi"))?.apiKey ?? null;
    if (vKey) {
        for (const id of vapiIds) await vapi(vKey, `/assistant/${id}`, { method: "DELETE" }).then(() => out.agentsRemoved++).catch(() => out.notes.push(`Vapi assistant ${id} could not be deleted. Remove it in Vapi → Assistants.`));
        const listed = await vapi<{ id: string; number?: string }[]>(vKey, "/phone-number", { query: { limit: 100 } }).catch(() => null);
        if (listed === null) out.notes.push("Vapi phone numbers could not be listed. Remove them in Vapi → Phone Numbers.");
        const vapiNumbers = (listed ?? []).map((n) => n.number).filter(Boolean) as string[];
        for (const n of listed ?? []) await vapi(vKey, `/phone-number/${n.id}`, { method: "DELETE" }).then(() => out.vapiNumbersRemoved++).catch(() => out.notes.push(`Vapi number ${n.number ?? n.id} could not be deleted. Remove it in Vapi → Phone Numbers.`));

        // give back the Twilio numbers that were connected to Vapi (only those, never others in the account)
        const tw = await storedCredential(workspaceId, "twilio");
        if (tw?.accountSid && tw.authToken && vapiNumbers.length) {
            const owned = await listVoiceNumbers(workspaceId, tw.accountSid, tw.authToken).catch(() => null);
            if (owned === null) out.notes.push("Twilio numbers could not be listed. Release them in Twilio → Phone Numbers.");
            for (const o of (owned ?? []).filter((x) => vapiNumbers.includes(x.number)))
                await twilio(tw.accountSid, tw.authToken, `/IncomingPhoneNumbers/${o.sid}.json`, { method: "DELETE" }).then(() => out.twilioNumbersReleased++).catch(() => out.notes.push(`Twilio number ${o.number} could not be released. Release it in Twilio → Phone Numbers.`));
        }
    }
    return out;
}
