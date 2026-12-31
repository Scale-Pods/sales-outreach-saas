/**
 * What a campaign's AI-written values know and how they sound: the WhatsApp knowledge base (all of it
 * or chosen documents), the knowledge and writing rules of an agent the workspace created, or nothing
 * but the lead's own data. Kept in workspace_settings, one row per campaign, so it needs no new column.
 */
import { z } from "zod";
import { db, eq } from "@/lib/supabase/admin";
import type { WhatsAppAiSetup } from "./ai-reply";
import type { WhatsAppKbFile } from "./knowledge";

export const CampaignAiInput = z.object({
    source: z.enum(["whatsapp", "agent", "none"]).default("whatsapp"),
    /** with source "agent": whose knowledge and writing rules */
    agent_id: z.string().uuid().nullable().default(null),
    /** the documents to use; null means all of them */
    file_ids: z.array(z.string().uuid()).max(50).nullable().default(null),
    tone: z.string().trim().max(120).default(""),
});
export type CampaignAi = z.infer<typeof CampaignAiInput>;
export const DEFAULT_CAMPAIGN_AI: CampaignAi = { source: "whatsapp", agent_id: null, file_ids: null, tone: "" };

const PREFIX = "whatsapp.campaign_ai.";
const settingKey = (campaignId: string) => `${PREFIX}${campaignId}`;
const read = (value: unknown): CampaignAi => {
    const p = CampaignAiInput.safeParse(value);
    return p.success ? p.data : DEFAULT_CAMPAIGN_AI;
};

// Neither read hides a database error: a campaign told to use only its leads' data must not quietly
// write from the knowledge base because its choice couldn't be read.
/** Every campaign's choice in a workspace, by campaign id. */
export async function campaignAiSettings(workspaceId: string): Promise<Map<string, CampaignAi>> {
    const rows = await db.get<{ key: string; value: unknown }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=like.${PREFIX}*&select=key,value`);
    return new Map(rows.filter((r) => r.key.startsWith(PREFIX)).map((r) => [r.key.slice(PREFIX.length), read(r.value)]));
}

export async function loadCampaignAi(workspaceId: string, campaignId: string): Promise<CampaignAi> {
    const [row] = await db.get<{ value: unknown }[]>(`workspace_settings?workspace_id=${eq(workspaceId)}&key=${eq(settingKey(campaignId))}&select=value&limit=1`);
    return row ? read(row.value) : DEFAULT_CAMPAIGN_AI;
}

export async function saveCampaignAi(workspaceId: string, campaignId: string, ai: CampaignAi, userId?: string | null) {
    await db.insert(
        "workspace_settings",
        { workspace_id: workspaceId, key: settingKey(campaignId), value: ai, updated_by: userId ?? null, updated_at: new Date().toISOString() },
        { upsert: "workspace_id,key" },
    );
}

export async function removeCampaignAi(workspaceId: string, campaignId: string) {
    await db.remove(`workspace_settings?workspace_id=${eq(workspaceId)}&key=${eq(settingKey(campaignId))}`).catch(() => undefined);
}

type AgentRow = { id: string; name: string; tone_instructions?: string | null; custom_constraints?: string | null };

/** The workspace's AI setup narrowed to what this campaign chose. */
export async function applyCampaignAi(setup: WhatsAppAiSetup, ai: CampaignAi, workspaceId: string): Promise<WhatsAppAiSetup> {
    const config = ai.tone ? { ...setup.config, tone: ai.tone } : setup.config;
    const wanted = <T extends { id: string }>(files: T[]) => (ai.file_ids ? files.filter((f) => ai.file_ids!.includes(f.id)) : files);
    const noKb = { ...setup.kb, companyBrief: "", faqs: [] };
    if (ai.source === "none") return { ...setup, config, kb: noKb, files: [] };
    if (ai.source === "agent" && ai.agent_id) {
        const [[agent], files] = await Promise.all([
            db.get<AgentRow[]>(`workspace_agents?id=${eq(ai.agent_id)}&workspace_id=${eq(workspaceId)}&select=id,name,tone_instructions,custom_constraints&limit=1`),
            db.get<WhatsAppKbFile[]>(`agent_knowledge_files?agent_id=${eq(ai.agent_id)}&workspace_id=${eq(workspaceId)}&select=id,filename,mime_type,size_bytes,extracted_text,created_at&order=created_at.asc`),
        ]);
        // an agent deleted since: the workspace's own knowledge is the safe choice
        if (agent) {
            const guidance = [agent.tone_instructions, agent.custom_constraints].filter((x) => x?.trim()).join("\n").slice(0, 2000);
            return { ...setup, config, kb: noKb, files: wanted(files), ...(guidance ? { guidance } : {}) };
        }
        return { ...setup, config };
    }
    return { ...setup, config, files: wanted(setup.files) };
}

/**
 * For a reply to someone a campaign wrote to: when that campaign (the latest one for them) picked an agent,
 * the reply uses that agent's knowledge and writing rules too. Otherwise the workspace's setup stands.
 */
export async function applyChatCampaignAgent(setup: WhatsAppAiSetup, workspaceId: string, contact: string): Promise<WhatsAppAiSetup> {
    try {
        const [last] = await db.get<{ campaign_id: string }[]>(
            `channel_messages?workspace_id=${eq(workspaceId)}&channel=eq.whatsapp&contact=${eq(contact)}&direction=eq.outbound&campaign_id=not.is.null&select=campaign_id&order=sent_at.desc&limit=1`,
        );
        if (!last) return setup;
        const ai = await loadCampaignAi(workspaceId, last.campaign_id);
        return ai.source === "agent" && ai.agent_id ? await applyCampaignAi(setup, ai, workspaceId) : setup;
    } catch (e) {
        // the workspace's own knowledge is still a safe answer
        console.error("[whatsapp/campaign-ai] campaign agent for a reply:", (e as Error)?.message);
        return setup;
    }
}

export type AiSources = {
    whatsapp: { brief: boolean; faqs: number; files: { id: string; name: string }[] };
    agents: { id: string; name: string; files: { id: string; name: string }[] }[];
};

/** What a campaign can pick from. */
export async function aiSources(workspaceId: string): Promise<AiSources> {
    const ws = eq(workspaceId);
    const [kb, files, agents, agentFiles] = await Promise.all([
        db.get<{ value: any }[]>(`workspace_settings?workspace_id=${ws}&key=eq.whatsapp.kb&select=value&limit=1`).catch(() => []),
        db.get<{ id: string; filename: string }[]>(`whatsapp_knowledge_files?workspace_id=${ws}&select=id,filename&order=created_at.asc`).catch(() => []),
        db.get<{ id: string; name: string }[]>(`workspace_agents?workspace_id=${ws}&agent_type=eq.reply_agent&select=id,name&order=created_at.desc&limit=100`).catch(() => []),
        db.get<{ id: string; agent_id: string; filename: string }[]>(`agent_knowledge_files?workspace_id=${ws}&select=id,agent_id,filename&order=created_at.asc&limit=1000`).catch(() => []),
    ]);
    const base = kb[0]?.value ?? {};
    return {
        whatsapp: {
            brief: Boolean(String(base.companyBrief || "").trim()),
            faqs: Array.isArray(base.faqs) ? base.faqs.filter((f: any) => f?.question?.trim?.() && f?.answer?.trim?.()).length : 0,
            files: files.map((f) => ({ id: f.id, name: f.filename })),
        },
        agents: agents.map((a) => ({ id: a.id, name: a.name, files: agentFiles.filter((f) => f.agent_id === a.id).map((f) => ({ id: f.id, name: f.filename })) })),
    };
}
