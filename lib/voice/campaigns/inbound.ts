/**
 * Who answers a campaign's number.
 *  - "always": the number is pointed straight at the incoming agent in Vapi.
 *  - "hours": the number has no fixed agent, so Vapi asks us on each call ("assistant-request") and we
 *    answer with the agent during opening hours, or with a spoken "we are closed" message outside them.
 */
import { HttpError } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { inboundAllowed } from "@/lib/platform/plan";
import { storedCredential, vapi, voiceWebhook } from "@/lib/voice/vapi/server";
import { webhookServer } from "@/lib/voice/vapi/catalog";
import { WEEKDAYS, validTimezone } from "./campaigns";
import { CLOSED_MESSAGE, isOpen, type InboundHours } from "./inbound-hours";
import { attachNumber, dialnexaMessage, dialnexaRequest, listDialnexaNumbers, requireDialnexaKey } from "@/lib/voice/dialnexa/server";
import { isDialnexaNumber } from "@/lib/voice/stack";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function parseInboundHours(h: Partial<InboundHours> | undefined): InboundHours {
    const mode = h?.mode === "hours" ? "hours" : "always";
    const days = Array.isArray(h?.days) ? [...new Set(h.days.map((d) => String(d).toLowerCase()))].filter((d) => (WEEKDAYS as readonly string[]).includes(d)) : [];
    const start = String(h?.start || "09:00");
    const end = String(h?.end || "18:00");
    const timezone = String(h?.timezone || "UTC");
    if (!validTimezone(timezone)) throw new HttpError(400, "Pick a valid timezone for incoming calls");
    if (mode === "hours") {
        if (!days.length) throw new HttpError(400, "Pick at least one day for incoming calls");
        if (!TIME.test(start) || !TIME.test(end) || start === end) throw new HttpError(400, "Incoming call hours must be two different HH:MM times");
    }
    return { mode, days, start, end, timezone, closedMessage: String(h?.closedMessage || "").trim().slice(0, 500) || CLOSED_MESSAGE };
}

async function vapiKey(workspaceId: string) {
    const key = (await storedCredential(workspaceId, "vapi"))?.apiKey;
    if (!key) throw new HttpError(400, "Connect your Vapi key first (Agent studio → Vapi setup).");
    return key;
}

/** Points the number in Vapi according to the setting. Throws if Vapi did not take the change. */
export async function routeNumber(workspaceId: string, numberId: string, assistantId: string, hours: InboundHours) {
    if (isDialnexaNumber(numberId)) {
        const key = await requireDialnexaKey(workspaceId);
        const number = (await listDialnexaNumbers(key)).find((n) => n.id === numberId);
        if (number?.shared) throw new HttpError(400, "Shared numbers cannot take incoming calls. Choose a number that is not shared.");
        const on = await shouldAnswer(workspaceId, hours);
        const [c] = await db.get<{ voice_assistant_id: string | null }[]>(`campaigns?workspace_id=${eq(workspaceId)}&voice_phone_number_id=${eq(numberId)}&voice_inbound_assistant_id=not.is.null&select=voice_assistant_id&limit=1`);
        await linkDialnexaInbound(workspaceId, numberId, assistantId, c?.voice_assistant_id ?? null, on);
        return;
    }
    const key = await vapiKey(workspaceId);
    if (hours.mode === "always") {
        await vapi(key, `/phone-number/${numberId}`, { method: "PATCH", body: { assistantId } });
        return;
    }
    const server = webhookServer(voiceWebhook.url, voiceWebhook.secret, workspaceId);
    if (!server) throw new HttpError(503, "Set hours need the app's public address (APP_URL) on the server.");
    await vapi(key, `/phone-number/${numberId}`, { method: "PATCH", body: { assistantId: null, server } });
    const now = await vapi<{ assistantId?: string | null }>(key, `/phone-number/${numberId}`);
    if (now.assistantId) throw new HttpError(502, "Vapi kept a fixed agent on this number. Remove it in Vapi (Phone numbers) and save again.");
}

/** Incoming agent removed: the number answers with the campaign's outbound agent again. */
export async function restoreNumber(workspaceId: string, numberId: string, assistantId: string) {
    if (isDialnexaNumber(numberId)) {
        await attachNumber(await requireDialnexaKey(workspaceId), assistantId, numberId, "inbound");
        return setOff(workspaceId, numberId, false);
    }
    await vapi(await vapiKey(workspaceId), `/phone-number/${numberId}`, { method: "PATCH", body: { assistantId } });
}

/** True when a campaign decides who answers this number, so an agent deploy must leave it alone. */
export async function numberHasInboundAgent(workspaceId: string, numberId: string) {
    const rows = await db
        .get<{ id: string }[]>(`campaigns?workspace_id=${eq(workspaceId)}&voice_phone_number_id=${eq(numberId)}&voice_inbound_assistant_id=not.is.null&select=id&limit=1`)
        .catch(() => []); // column not there yet (migration not run)
    return rows.length > 0;
}

/** Reply to Vapi's assistant-request. Must be quick: Vapi waits 7.5 seconds in total. */
export async function answerInbound(workspaceId: string, numberId: string): Promise<{ assistantId: string } | { error: string }> {
    const [c] = await db.get<{ voice_inbound_assistant_id: string; voice_inbound_hours: InboundHours | null }[]>(
        `campaigns?workspace_id=${eq(workspaceId)}&voice_phone_number_id=${eq(numberId)}&voice_inbound_assistant_id=not.is.null&select=voice_inbound_assistant_id,voice_inbound_hours&limit=1`,
    );
    if (!c) return { error: "Sorry, we can't take your call right now. Please try again later." };
    // the plan's incoming-call allowance; if the plan can't be read the call is not answered (fails closed)
    if (!(await inboundAllowed(workspaceId).catch(() => false))) return { error: "Sorry, we can't take your call right now. Please try again later." };
    const hours = c.voice_inbound_hours;
    if (hours && !isOpen(hours)) return { error: hours.closedMessage || CLOSED_MESSAGE };
    return { assistantId: c.voice_inbound_assistant_id };
}

/**
 * Called after an incoming call ends. When the plan's incoming allowance is used up, a number that is pointed straight at
 * the agent is switched to "ask us on every call", so answerInbound can refuse further calls. Best effort: never throws.
 */
export async function enforceInboundAllowance(workspaceId: string, numberId: string | null) {
    try {
        if (!numberId || (await inboundAllowed(workspaceId)) || !(await numberHasInboundAgent(workspaceId, numberId))) return;
        if (isDialnexaNumber(numberId)) return void (await syncDialnexaInbound({ workspaceId }));
        const server = webhookServer(voiceWebhook.url, voiceWebhook.secret, workspaceId);
        if (!server) return;
        await vapi(await vapiKey(workspaceId), `/phone-number/${numberId}`, { method: "PATCH", body: { assistantId: null, server } });
    } catch (e) {
        console.error("[inbound] could not enforce the incoming allowance", (e as Error).message);
    }
}

/*
 * Dialnexa cannot ask us on each call, so "set hours" and the incoming allowance work by linking the
 * incoming agent to the number while it may answer and unlinking it while it may not. The campaign
 * keeps calling out from the number either way. Unlinked numbers are remembered in workspace_settings.
 */
const OFF_KEY = "voice.inbound_off";

async function offNumbers(workspaceId: string): Promise<Record<string, boolean>> {
    const rows = await db.get<{ value: Record<string, boolean> }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=eq.${OFF_KEY}&select=value`);
    return rows[0]?.value ?? {};
}

async function setOff(workspaceId: string, numberId: string, off: boolean) {
    const all = await offNumbers(workspaceId);
    if (!!all[numberId] === off) return;
    if (off) all[numberId] = true;
    else delete all[numberId];
    await db.insert("workspace_settings", { workspace_id: workspaceId, key: OFF_KEY, value: all }, { upsert: "workspace_id,key" });
}

const shouldAnswer = async (workspaceId: string, hours: InboundHours | null) => (!hours || isOpen(hours)) && (await inboundAllowed(workspaceId));

async function linkDialnexaInbound(workspaceId: string, numberId: string, inboundId: string, outboundId: string | null, on: boolean) {
    const key = await requireDialnexaKey(workspaceId);
    if (on) await attachNumber(key, inboundId, numberId, "inbound");
    else {
        const r = await dialnexaRequest(key, `/agents/${encodeURIComponent(inboundId)}/phone-numbers/${encodeURIComponent(numberId)}`, { method: "DELETE" });
        // 404 = it was not linked
        if (!(r.status >= 200 && r.status < 300) && r.status !== 404) throw new HttpError(502, `Dialnexa: ${dialnexaMessage(r)}`);
        if (outboundId) await attachNumber(key, outboundId, numberId, "outbound");
    }
    await setOff(workspaceId, numberId, !on);
}

/**
 * Brings every Dialnexa number with an incoming agent in line with its hours and the plan. Run once a
 * minute by the engine; `force` re-links even when nothing changed (after an agent was re-created).
 */
export async function syncDialnexaInbound(o: { workspaceId?: string; force?: boolean } = {}) {
    type Row = { workspace_id: string; voice_phone_number_id: string; voice_assistant_id: string | null; voice_inbound_assistant_id: string; voice_inbound_hours: InboundHours | null };
    const rows = await db
        .get<Row[]>(`campaigns?voice_inbound_assistant_id=not.is.null${o.workspaceId ? `&workspace_id=${eq(o.workspaceId)}` : ""}&select=workspace_id,voice_phone_number_id,voice_assistant_id,voice_inbound_assistant_id,voice_inbound_hours&limit=2000`)
        .catch(() => [] as Row[]);
    let changed = 0;
    for (const r of rows) {
        if (!isDialnexaNumber(r.voice_phone_number_id)) continue;
        try {
            const on = await shouldAnswer(r.workspace_id, r.voice_inbound_hours);
            if (!o.force && on !== !!(await offNumbers(r.workspace_id))[r.voice_phone_number_id]) continue;
            await linkDialnexaInbound(r.workspace_id, r.voice_phone_number_id, r.voice_inbound_assistant_id, r.voice_assistant_id, on);
            changed++;
        } catch (e) {
            console.error("[inbound] could not update a Dialnexa number", (e as Error).message);
        }
    }
    return changed;
}
