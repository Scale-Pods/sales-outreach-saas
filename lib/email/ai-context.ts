import { stripQuotedHistoryAndSignature } from './notification-template';
import { selectKnowledgeBase, type KnowledgeFile } from './kb-retrieval';

/**
 * Helpers that keep AI reply prompts small without losing what matters.
 * - Quoted history is removed from each thread message (every reply usually
 *   carries the whole thread again, which multiplied token use).
 * - The thread uses the most recent messages, not the oldest.
 * - A small knowledge base is sent whole and in a stable order (so the provider's
 *   prompt cache can reuse it); a large one is cut down to the passages that
 *   match the conversation.
 */

const UNIBOX_SUFFIX = /\n\n\.\.\.read the full reply in Unibox$/;

export function cleanMessageForPrompt(raw: string | null | undefined, maxChars: number): string {
  const { excerpt } = stripQuotedHistoryAndSignature(raw);
  const text = excerpt.replace(UNIBOX_SUFFIX, '').trim();
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()} …`;
}

export interface PromptThreadMessage {
  direction?: string | null;
  body_text?: string | null;
}

/**
 * Formats the latest messages of a thread (input in chronological order) within a budget.
 * Newest messages are kept first when the budget runs out; output stays chronological.
 */
export function buildThreadHistoryForPrompt(
  messages: PromptThreadMessage[] | null | undefined,
  options: { maxMessages?: number; maxCharsPerMessage?: number; totalBudget?: number } = {}
): string {
  const maxMessages = options.maxMessages ?? 6;
  const perMessage = options.maxCharsPerMessage ?? 800;
  const budget = options.totalBudget ?? 4000;
  const recent = (messages || []).slice(-maxMessages);
  const picked: string[] = [];
  let used = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    const m = recent[i];
    const body = cleanMessageForPrompt(m.body_text, perMessage);
    if (!body) continue;
    const line = `[${String(m.direction || 'message').toUpperCase()}]: ${body}`;
    if (used + line.length > budget && picked.length > 0) break;
    picked.unshift(line);
    used += line.length;
  }
  return picked.join('\n---\n');
}

export type { KnowledgeFile };

/** @deprecated Use selectKnowledgeBase from ./kb-retrieval (returns which passages were used). */
export function selectKnowledgeBaseContext(
  files: KnowledgeFile[] | null | undefined,
  queryText: string,
  budgetChars = 6000
): string {
  return selectKnowledgeBase(files, queryText, { budgetChars }).text;
}
