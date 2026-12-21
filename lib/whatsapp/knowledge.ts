/**
 * The WhatsApp knowledge base the AI answers from: the company brief and FAQs saved on the settings
 * page ("whatsapp.kb"), plus uploaded documents (table whatsapp_knowledge_files, text only).
 *
 * Token use follows the email Reply Agent (lib/email/kb-retrieval.ts): a small knowledge base is sent
 * whole, in a stable order so the provider's prompt cache can reuse it; a larger one is cut to an
 * overview plus the passages that best match the customer's latest message.
 */
import { db, eq } from "@/lib/supabase/admin";
import { selectKnowledgeBase, type KbQuery, type KnowledgeFile } from "@/lib/email/kb-retrieval";
import type { KnowledgeBase } from "@/lib/saas/channels";

export const MAX_KB_FILES = 10;
export const MAX_KB_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_KB_CHARS = 120_000;

export type WhatsAppKbFile = { id: string; filename: string; mime_type: string | null; size_bytes: number; created_at: string; extracted_text?: string };

/** Uploaded documents, text included. Empty before 10_whatsapp_knowledge.sql runs. */
export async function knowledgeFiles(workspaceId: string): Promise<WhatsAppKbFile[]> {
    return db
        .get<WhatsAppKbFile[]>(`whatsapp_knowledge_files?workspace_id=${eq(workspaceId)}&select=id,filename,mime_type,size_bytes,extracted_text,created_at&order=created_at.asc`)
        .catch(() => []);
}

/** Brief, FAQs and documents as files for retrieval, brief first so it is the overview. */
export function knowledgeAsFiles(kb: Pick<KnowledgeBase, "companyBrief" | "faqs">, files: WhatsAppKbFile[]): KnowledgeFile[] {
    const out: KnowledgeFile[] = [];
    if (kb.companyBrief?.trim()) out.push({ filename: "Company overview", extracted_text: `# Overview\n${kb.companyBrief.trim()}` });
    const faqs = (kb.faqs ?? []).filter((f) => f?.question?.trim() && f?.answer?.trim());
    if (faqs.length) out.push({ filename: "FAQs", extracted_text: faqs.map((f) => `Q: ${f.question.trim()}\nA: ${f.answer.trim()}`).join("\n\n") });
    for (const f of files) out.push({ filename: f.filename, extracted_text: f.extracted_text ?? "" });
    return out;
}

/** The knowledge text for one AI call, sized for a WhatsApp reply or line. */
export function knowledgeFor(kb: Pick<KnowledgeBase, "companyBrief" | "faqs">, files: WhatsAppKbFile[], query: KbQuery | string, budgetChars = 5000) {
    return selectKnowledgeBase(knowledgeAsFiles(kb, files), query, { budgetChars, wholeLimitChars: Math.round(budgetChars * 1.3), maxChunks: 8 });
}
