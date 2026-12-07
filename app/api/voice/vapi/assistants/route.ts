import { HttpError, handle, requireSession, requireWorkspace } from "@/lib/platform/api";
import { vapi, voiceWebhook, resolveVapiKey } from "@/lib/voice/vapi/server";
import { analysisMetadata, buildAssistantPayload, webhookServer } from "@/lib/voice/vapi/catalog";
import type { AnalysisSettings, DeployableAgent } from "@/lib/voice/vapi/catalog";

/** Lists the tenant's Vapi assistants. */
export const GET = handle(async (req) => {
    await requireSession();
    const list = await vapi<any[]>((await resolveVapiKey(req)), "/assistant", { query: { limit: 100 } });
    return {
        assistants: list.map((a) => ({
            id: a.id,
            name: a.name ?? "Unnamed assistant",
            model: a.model ? `${a.model.provider ?? ""} · ${a.model.model ?? ""}` : null,
            voice: a.voice ? `${a.voice.provider ?? ""} · ${a.voice.voiceId ?? ""}` : null,
            analysisConnected: a.metadata?.sp_source === "scalepods" && !!a.server?.url,
            updatedAt: a.updatedAt,
        })),
    };
});

/** Creates a Vapi assistant from a ScalePods agent, wired to the n8n sentiment workflow. */
export const POST = handle(async (req) => {
    const session = await requireWorkspace();
    const key = (await resolveVapiKey(req));
    const { agent, analysis } = (await req.json().catch(() => ({}))) as { agent?: DeployableAgent; analysis?: AnalysisSettings };
    if (!agent || !analysis) throw new HttpError(400, "Missing agent or analysis settings");
    const ws = session.workspaceId;
    const body = {
        ...buildAssistantPayload(agent),
        metadata: analysisMetadata(analysis, ws, agent.name),
        ...(webhookServer(voiceWebhook.url, voiceWebhook.secret, ws) ? { server: webhookServer(voiceWebhook.url, voiceWebhook.secret, ws) } : {}),
    };
    const created = await vapi<any>(key, "/assistant", { method: "POST", body });
    return { id: created.id, name: created.name, webhook: !!voiceWebhook.url };
});
