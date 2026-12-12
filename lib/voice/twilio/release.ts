import { HttpError } from "@/lib/platform/api";
import { db, eq, supabaseConfigured } from "@/lib/supabase/admin";
import { storedCredential, twilio, vapi } from "@/lib/voice/vapi/server";

/**
 * Giving a Twilio number back (stops its monthly rental, cannot be undone).
 * Order matters: check nothing live depends on it, release on Twilio, then tidy up Vapi and our records.
 * If Twilio refuses, nothing else has been touched.
 */
const NUMBER_SID = /^PN[0-9a-f]{32}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function numberUsage(workspaceId: string, sid: string, token: string, numberSid: string) {
    if (!NUMBER_SID.test(numberSid)) throw new HttpError(400, "Pick one of your Twilio numbers.");
    const owned = await twilio<{ phone_number: string }>(sid, token, `/IncomingPhoneNumbers/${numberSid}.json`);
    const number = owned.phone_number;

    const vapiKey = (await storedCredential(workspaceId, "vapi"))?.apiKey ?? null;
    const vapiIds = vapiKey
        ? (await vapi<{ id: string; number?: string }[]>(vapiKey, "/phone-number", { query: { limit: 100 } })).filter((n) => n.number === number).map((n) => n.id)
        : [];

    let activeCampaigns: string[] = [];
    let agents: string[] = [];
    if (vapiIds.length && supabaseConfigured() && UUID.test(workspaceId)) {
        const [campaigns, settings, using] = await Promise.all([
            db.get<{ name: string; voice_phone_number_id: string | null }[]>(`campaigns?workspace_id=${eq(workspaceId)}&voice_enabled=is.true&status=eq.active&select=name,voice_phone_number_id`),
            db.get<{ default_phone_number_id: string | null }[]>(`workspace_voice_settings?workspace_id=${eq(workspaceId)}&select=default_phone_number_id`),
            db.get<{ name: string; phone_number_id: string | null }[]>(`voice_agents?workspace_id=${eq(workspaceId)}&select=name,phone_number_id`).catch(() => []),
        ]);
        const fallback = settings[0]?.default_phone_number_id ?? null;
        activeCampaigns = campaigns.filter((c) => vapiIds.includes(c.voice_phone_number_id ?? fallback ?? "")).map((c) => c.name);
        agents = using.filter((a) => vapiIds.includes(a.phone_number_id ?? "")).map((a) => a.name);
    }
    return { number, inVapi: vapiIds.length > 0, activeCampaigns, agents, vapiIds, vapiKey };
}

export async function releaseNumber(workspaceId: string, sid: string, token: string, numberSid: string, confirm: string) {
    const use = await numberUsage(workspaceId, sid, token, numberSid);
    if (use.activeCampaigns.length) throw new HttpError(409, `Pause these campaigns first, they call from this number: ${use.activeCampaigns.join(", ")}.`);
    if (confirm !== use.number.slice(-4)) throw new HttpError(400, "Type the last 4 digits of the number to confirm.");

    await twilio(sid, token, `/IncomingPhoneNumbers/${numberSid}.json`, { method: "DELETE" });

    const warnings: string[] = [];
    for (const id of use.vapiIds) {
        await vapi(use.vapiKey!, `/phone-number/${id}`, { method: "DELETE" }).catch(() => warnings.push("Remove the old entry in Vapi → Phone Numbers: it could not be deleted automatically."));
    }
    if (supabaseConfigured() && UUID.test(workspaceId)) {
        const quiet = (p: Promise<unknown>) => p.catch(() => null);
        for (const id of use.vapiIds) {
            const mine = `workspace_id=${eq(workspaceId)}`;
            await quiet(db.update(`workspace_voice_settings?${mine}&default_phone_number_id=${eq(id)}`, { default_phone_number_id: null }));
            await quiet(db.update(`campaigns?${mine}&voice_phone_number_id=${eq(id)}`, { voice_phone_number_id: null }));
            await quiet(db.update(`voice_agents?${mine}&phone_number_id=${eq(id)}`, { phone_number_id: null }));
        }
        await quiet(db.update(`twilio_phone_numbers?workspace_id=${eq(workspaceId)}&twilio_sid=${eq(numberSid)}`, { status: "released", vapi_phone_id: null }));
    }
    return { ok: true, number: use.number, warnings };
}
