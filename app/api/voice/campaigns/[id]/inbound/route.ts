import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { db, eq } from "@/lib/supabase/admin";
import { getCampaign } from "@/lib/voice/campaigns/campaigns";
import { parseInboundHours, restoreNumber, routeNumber } from "@/lib/voice/campaigns/inbound";

/** PUT { assistantId | null, hours } — the agent that answers calls to this campaign's number, and when. */
export const PUT = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
    const s = await requireRealWorkspace();
    const c = await getCampaign(s.workspaceId, (await ctx.params).id);
    if (!("voice_inbound_assistant_id" in c)) throw new HttpError(503, "Run supabase/migrations/shared/20261214_inbound_agent.sql first.");
    const b = (await req.json().catch(() => ({}))) as { assistantId?: string | null; hours?: Record<string, unknown> };
    const assistantId = String(b.assistantId || "").trim() || null;
    const number = c.voice_phone_number_id as string | null;
    if (!number) throw new HttpError(400, "This campaign has no phone number.");

    if (!assistantId) {
        if (c.voice_inbound_assistant_id) await restoreNumber(s.workspaceId, number, c.voice_assistant_id);
        await db.update(`campaigns?id=${eq(c.id)}`, { voice_inbound_assistant_id: null, voice_inbound_hours: null });
        return { ok: true };
    }

    // only an assistant of this workspace's own incoming (or "both") agents
    const agents = await db.get<{ vapi_assistant_id: string | null; config: { direction?: string; inboundAssistantId?: string | null } }[]>(
        `voice_agents?workspace_id=${eq(s.workspaceId)}&select=vapi_assistant_id,config`,
    );
    const ok = agents.some((a) => (a.config.direction === "inbound" && a.vapi_assistant_id === assistantId) || (a.config.direction === "both" && a.config.inboundAssistantId === assistantId));
    if (!ok) throw new HttpError(400, "Pick an agent built for incoming calls (direction Inbound or Both) and deployed.");

    const other = await db.get<{ name: string }[]>(
        `campaigns?workspace_id=${eq(s.workspaceId)}&voice_phone_number_id=${eq(number)}&voice_inbound_assistant_id=not.is.null&id=neq.${c.id}&select=name&limit=1`,
    );
    if (other.length) throw new HttpError(409, `This number already has an incoming agent in the campaign “${other[0].name}”.`);

    const hours = parseInboundHours(b.hours);
    // saved first, so a call arriving right after Vapi changes already finds the setting
    await db.update(`campaigns?id=${eq(c.id)}`, { voice_inbound_assistant_id: assistantId, voice_inbound_hours: hours });
    try {
        await routeNumber(s.workspaceId, number, assistantId, hours);
    } catch (e) {
        await db.update(`campaigns?id=${eq(c.id)}`, { voice_inbound_assistant_id: c.voice_inbound_assistant_id, voice_inbound_hours: c.voice_inbound_hours });
        throw e;
    }
    return { ok: true };
});
