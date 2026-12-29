import { HttpError, handle, requireSession, requireWorkspace } from "@/lib/platform/api";
import { vapi, resolveVapiKey, storedCredential } from "@/lib/voice/vapi/server";
import { db, eq } from "@/lib/supabase/admin";
import { assertCanAddNumber } from "@/lib/platform/plan";
import { listDialnexaNumbers, requireDialnexaKey } from "@/lib/voice/dialnexa/server";
import { getStack } from "@/lib/voice/profile";

/** Phone numbers registered in the tenant's Vapi account (or Dialnexa account, for that stack). */
export const GET = handle(async (req) => {
    await requireSession();
    const { workspaceId } = await requireWorkspace();
    if ((await getStack(workspaceId)) === "dialnexa") return { numbers: await listDialnexaNumbers(await requireDialnexaKey(workspaceId)) };
    const list = await vapi<any[]>((await resolveVapiKey(req)), "/phone-number", { query: { limit: 100 } });
    return {
        numbers: list.map((n) => ({
            id: n.id,
            number: n.number ?? n.sipUri ?? "—",
            name: n.name ?? null,
            provider: n.provider,
            assistantId: n.assistantId ?? null,
            status: n.status ?? null,
            createdAt: n.createdAt,
        })),
    };
});

/** Imports a Twilio number into Vapi (Vapi then manages the Twilio voice webhook for it). */
export const POST = handle(async (req) => {
    await requireSession();
    const key = (await resolveVapiKey(req));
    const body = await req.json().catch(() => ({}));
    const { number, assistantId, name } = body;
    let { twilioAccountSid, twilioAuthToken } = body;
    if (!twilioAccountSid || !twilioAuthToken) {
        const saved = await storedCredential((await requireWorkspace()).workspaceId, "twilio");
        twilioAccountSid = saved?.accountSid;
        twilioAuthToken = saved?.authToken;
    }
    const e164 = String(number || "").replace(/[^\d+]/g, "");
    if (!/^\+\d{8,15}$/.test(e164)) throw new HttpError(400, "Phone number must be in E.164 format, e.g. +14155550123");
    if (!/^AC[0-9a-f]{32}$/i.test(String(twilioAccountSid || ""))) throw new HttpError(400, "Invalid Twilio Account SID");
    if (!twilioAuthToken) throw new HttpError(400, "Missing Twilio Auth Token");
    const connected = await vapi<any[]>(key, "/phone-number", { query: { limit: 100 } });
    if (!connected.some((n) => n.number === e164)) await assertCanAddNumber((await requireWorkspace()).workspaceId, connected.length);
    const created = await vapi<any>(key, "/phone-number", {
        method: "POST",
        body: {
            provider: "twilio",
            number: e164,
            twilioAccountSid,
            twilioAuthToken,
            smsEnabled: false,
            ...(assistantId ? { assistantId } : {}),
            ...(name ? { name: String(name).slice(0, 40) } : {}),
        },
    });
    // remember in Supabase which Twilio number is connected to Vapi (best effort; migration 8)
    const ws = (await requireWorkspace()).workspaceId;
    await db.update(`twilio_phone_numbers?workspace_id=${eq(ws)}&phone_number=${eq(e164)}`, { vapi_phone_id: created.id }).catch(() => null);
    return { id: created.id, number: created.number, assistantId: created.assistantId ?? null };
});
