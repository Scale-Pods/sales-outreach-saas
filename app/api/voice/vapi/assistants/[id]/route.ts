import { HttpError, handle, requireSession, requireWorkspace } from "@/lib/platform/api";
import { vapi, voiceWebhook, resolveVapiKey } from "@/lib/voice/vapi/server";
import { analysisMetadata, buildAssistantPayload, webhookServer } from "@/lib/voice/vapi/catalog";
import type { AnalysisSettings, DeployableAgent } from "@/lib/voice/vapi/catalog";

const idOk = (id: string) => /^[a-zA-Z0-9-]{8,64}$/.test(id);

/**
 * Updates an assistant.
 *  - { agent, analysis }        → full update from the ScalePods builder
 *  - { analysis, wiringOnly }   → only attach call-analysis metadata + webhook (keeps the
 *                                 assistant's own prompt/voice — used for imported agents)
 */
export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
    const session = await requireWorkspace();
    const key = (await resolveVapiKey(req));
    const { id } = await ctx.params;
    if (!idOk(id)) throw new HttpError(400, "Invalid assistant id");
    const { agent, analysis, wiringOnly } = (await req.json().catch(() => ({}))) as { agent?: DeployableAgent; analysis?: AnalysisSettings; wiringOnly?: boolean };
    if (!analysis) throw new HttpError(400, "Missing analysis settings");
    const ws = session.workspaceId;

    let name = agent?.name;
    let existingMeta: Record<string, unknown> = {};
    if (wiringOnly || !agent) {
        const current = await vapi<any>(key, `/assistant/${id}`);
        name = current.name;
        existingMeta = current.metadata ?? {};
    }
    const server = webhookServer(voiceWebhook.url, voiceWebhook.secret, ws);
    const body: Record<string, unknown> = {
        ...(agent && !wiringOnly ? buildAssistantPayload(agent) : {}),
        metadata: { ...existingMeta, ...analysisMetadata(analysis, ws, name ?? "AI agent") },
        ...(server ? { server } : {}),
    };
    if (wiringOnly) body.serverMessages = ["end-of-call-report"];
    const updated = await vapi<any>(key, `/assistant/${id}`, { method: "PATCH", body });
    return { id: updated.id, name: updated.name, webhook: !!server };
});

export const DELETE = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
    await requireSession();
    const { id } = await ctx.params;
    if (!idOk(id)) throw new HttpError(400, "Invalid assistant id");
    await vapi((await resolveVapiKey(req)), `/assistant/${id}`, { method: "DELETE" });
    return { ok: true };
});
