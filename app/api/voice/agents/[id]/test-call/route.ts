import { HttpError, handle, requireRealWorkspace } from "@/lib/platform/api";
import { resolveVapiKey, vapi } from "@/lib/voice/vapi/server";
import { db, eq } from "@/lib/supabase/admin";
import { getAgent } from "@/lib/voice/agents/server";
import { leadVariables } from "@/lib/voice/agents/agent";
import { assertCanTestCall } from "@/lib/platform/plan";
import { placeDialnexaCall, requireDialnexaKey } from "@/lib/voice/dialnexa/server";
import { isDialnexaAgent } from "@/lib/voice/stack";
import { getStack } from "@/lib/voice/profile";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Test call from the builder: the user's phone gets a real call from the deployed agent,
 * with the {{variables}} they typed (exactly what a campaign call would send for a lead).
 */
export const POST = handle(async (req, ctx: Ctx) => {
    const s = await requireRealWorkspace();
    const agent = await getAgent(s.workspaceId, (await ctx.params).id);
    if (!agent.vapi_assistant_id) throw new HttpError(400, "Deploy the agent first.");
    if (!agent.phone_number_id) throw new HttpError(400, "Choose the phone number this agent calls from (Phone number step) and deploy again.");
    const b = (await req.json().catch(() => ({}))) as { to?: string; variables?: Record<string, string> };
    const to = String(b.to || "").replace(/[^\d+]/g, "");
    if (!/^\+\d{8,15}$/.test(to)) throw new HttpError(400, "Your phone number must include the country code, e.g. +919876543210 or +14155550123");

    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(b.variables ?? {})) if (/^[a-zA-Z_]\w{0,40}$/.test(k)) vars[k] = String(v ?? "").slice(0, 300);
    const needed = leadVariables(agent.variables ?? []);
    const empty = needed.filter((k) => !vars[k]?.trim());
    if (empty.length) throw new HttpError(400, `Fill in a test value for: ${empty.map((k) => `{{${k}}}`).join(", ")}`);
    if (vars.first_name && !vars.name) vars.name = [vars.first_name, vars.last_name].filter(Boolean).join(" ");

    await assertCanTestCall(s.workspaceId);
    let call: { id: string; status?: string };
    if (isDialnexaAgent(agent.vapi_assistant_id)) {
        const r = await placeDialnexaCall(await requireDialnexaKey(s.workspaceId), { agentId: agent.vapi_assistant_id, phoneNumberId: agent.phone_number_id, to, variables: vars, notes: { sp_test_call: "true" } });
        if (!r.ok) throw new HttpError(400, `Dialnexa: ${r.reason}`);
        call = { id: r.callId };
    } else {
        const sip = (await getStack(s.workspaceId)) === "maqsam_vapi";
        call = await vapi<any>(await resolveVapiKey(req, s), "/call", {
            method: "POST",
            body: {
                assistantId: agent.vapi_assistant_id,
                phoneNumberId: agent.phone_number_id,
                customer: { number: to, ...(vars.name ? { name: vars.name.slice(0, 40) } : {}) },
                assistantOverrides: {
                    variableValues: vars,
                    metadata: { sp_workspace_id: s.workspaceId, sp_agent_id: agent.id, sp_test_call: "true" },
                    ...(sip ? {} : { transportConfigurations: [{ provider: "twilio", timeout: agent.ring_timeout_seconds }] }),
                },
            },
        });
    }

    // Remember the values for next time + log the call so it shows in Call logs.
    await db.update(`voice_agents?id=${eq(agent.id)}`, { config: { ...agent.config, testVariables: vars } });
    await db
        .insert("voice_calls", {
            call_id: call.id,
            workspace_id: s.workspaceId,
            source: "test",
            assistant_id: agent.vapi_assistant_id,
            assistant_name: agent.name,
            phone_number_id: agent.phone_number_id,
            customer_phone: to,
            customer_name: vars.name || null,
            status: call.status ?? "queued",
        }, { upsert: "call_id", ignoreDuplicates: true })
        .catch(() => undefined);

    return { id: call.id, status: call.status ?? "queued" };
});
