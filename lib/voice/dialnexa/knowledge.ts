/**
 * Dialnexa knowledge bases. A short knowledge base fits in the agent's prompt; a longer one is also
 * uploaded to Dialnexa so the agent can look things up during a call, as Vapi agents do with their
 * search tool. API: POST /knowledge-base, POST /documents/upload, GET /documents.
 */
import { createHash } from "node:crypto";
import { db, eq } from "@/lib/supabase/admin";
import { loadKnowledge } from "@/lib/voice/agents/knowledge";
import { dialnexa, dialnexaMessage, dialnexaRequest } from "./server";

/** Dialnexa takes 20 MB a file; this is far below it and far above any real knowledge base. */
const FULL_KB_CHARS = 2_000_000;
const settingKey = (agentId: string) => `voice.dialnexa_kb.${agentId}`;
type Saved = { id: string; hash: string };

const saved = async (ws: string, agentId: string) =>
    (await db.get<{ value: Saved }[]>(`workspace_settings?workspace_id=${eq(ws)}&key=eq.${settingKey(agentId)}&select=value`).catch(() => []))[0]?.value ?? null;

async function upload(key: string, knowledgeBaseId: string, text: string) {
    const form = new FormData();
    form.set("knowledge_base_id", knowledgeBaseId);
    form.set("title", "Knowledge");
    form.set("file", new Blob([text], { type: "text/plain" }), "knowledge.txt");
    const r = await fetch("https://api.dialnexa.com/v1/documents/upload", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(60_000), cache: "no-store" });
    if (!r.ok) throw new Error(dialnexaMessage({ status: r.status, body: await r.json().catch(() => null) }));
}

/** Indexing takes a few seconds. A document that fails to index disappears from the list. */
async function waitUntilReady(key: string, knowledgeBaseId: string) {
    for (let i = 0; i < 12; i++) {
        const list = await dialnexa<any>(key, `/documents?knowledge_base_id=${encodeURIComponent(knowledgeBaseId)}&limit=5`);
        const doc = (list?.items ?? [])[0];
        if (!doc) throw new Error("Dialnexa could not index the knowledge base");
        if (doc.ingest_status === "ready") return;
        await new Promise((r) => setTimeout(r, 2500));
    }
}

export const deleteDialnexaKnowledgeBase = (key: string, id: string) => dialnexaRequest(key, `/knowledge-base/${encodeURIComponent(id)}`, { method: "DELETE" });

/**
 * Returns what to attach to the agent. `replaced` is the previous knowledge base, to delete once the
 * agent no longer uses it. An upload problem never blocks a deploy: the prompt still holds the first part.
 */
export async function syncDialnexaKnowledge(key: string, workspaceId: string, agentId: string, truncated: boolean) {
    const before = await saved(workspaceId, agentId);
    if (!truncated) {
        if (before) await db.remove(`workspace_settings?workspace_id=${eq(workspaceId)}&key=eq.${settingKey(agentId)}`).catch(() => undefined);
        return { ids: before ? ([] as string[]) : null, replaced: before?.id ?? null, ok: true };
    }
    const { text } = await loadKnowledge(workspaceId, agentId, FULL_KB_CHARS);
    const hash = createHash("sha256").update(text).digest("hex");
    if (before?.hash === hash) return { ids: [before.id], replaced: null, ok: true };
    let created: string | null = null;
    try {
        created = (await dialnexa<{ id: string }>(key, "/knowledge-base", { method: "POST", body: { name: `ScalePods ${agentId.slice(0, 8)} ${Date.now()}` } })).id;
        await upload(key, created, text);
        await waitUntilReady(key, created);
        await db.insert("workspace_settings", { workspace_id: workspaceId, key: settingKey(agentId), value: { id: created, hash } }, { upsert: "workspace_id,key" });
        return { ids: [created], replaced: before?.id ?? null, ok: true };
    } catch (e) {
        console.error("[dialnexa] knowledge base upload failed", (e as Error).message);
        if (created) await deleteDialnexaKnowledgeBase(key, created);
        return { ids: before ? [before.id] : null, replaced: null, ok: false };
    }
}

/** The agent is being deleted: its knowledge base goes with it. */
export async function removeDialnexaKnowledge(key: string | null, workspaceId: string, agentId: string) {
    const before = await saved(workspaceId, agentId);
    if (!before) return;
    if (key) await deleteDialnexaKnowledgeBase(key, before.id);
    await db.remove(`workspace_settings?workspace_id=${eq(workspaceId)}&key=eq.${settingKey(agentId)}`).catch(() => undefined);
}
