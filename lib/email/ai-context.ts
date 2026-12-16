import { stripQuotedHistoryAndSignature } from './notification-template';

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

const STOPWORDS = new Set(
  'about above after again against also because been before being below between both could does doing during each from further have having here hers herself himself into itself just more most myself only other ours over same should some such than that their theirs them then there these they this those through under until very what when where which while whom will with would your yours yourself please thanks thank hello regards'.split(
    ' '
  )
);

function terms(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]{3,}/gu) || []).filter((w) => !STOPWORDS.has(w));
}

export interface KnowledgeFile {
  filename?: string | null;
  extracted_text?: string | null;
}

/**
 * Returns knowledge-base text for the prompt within `budgetChars`.
 * Under budget: every file, whole, in stored order (stable → cache friendly).
 * Over budget: paragraphs ranked by overlap with `queryText`, kept in document order.
 */
export function selectKnowledgeBaseContext(
  files: KnowledgeFile[] | null | undefined,
  queryText: string,
  budgetChars = 24_000
): string {
  const docs = (files || []).filter((f) => (f.extracted_text || '').trim());
  const full = docs.map((k) => `--- KB: ${k.filename || 'document'} ---\n${(k.extracted_text || '').trim()}`).join('\n\n');
  if (full.length <= budgetChars) return full;

  type Chunk = { file: number; order: number; text: string; score: number };
  const chunks: Chunk[] = [];
  docs.forEach((doc, fileIdx) => {
    const paragraphs = (doc.extracted_text || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    let buf = '';
    let order = 0;
    const push = () => {
      if (buf.trim()) chunks.push({ file: fileIdx, order: order++, text: buf.trim(), score: 0 });
      buf = '';
    };
    for (const p of paragraphs) {
      if (p.length > 1500) {
        push();
        for (let i = 0; i < p.length; i += 1200) {
          buf = p.slice(i, i + 1200);
          push();
        }
        continue;
      }
      if (buf.length + p.length > 1200) push();
      buf += (buf ? '\n\n' : '') + p;
    }
    push();
  });

  const queryTerms = new Set(terms(queryText));
  for (const c of chunks) {
    const chunkTerms = terms(c.text);
    let hits = 0;
    for (const t of chunkTerms) if (queryTerms.has(t)) hits++;
    // Favour density so one long chunk does not win on size alone; keep a small bias for document openings.
    c.score = hits / Math.sqrt(chunkTerms.length + 1) + (c.order === 0 ? 0.05 : 0);
  }

  const ranked = [...chunks].sort((a, b) => b.score - a.score);
  const chosen: Chunk[] = [];
  let used = 0;
  for (const c of ranked) {
    const cost = c.text.length + 40;
    if (used + cost > budgetChars) continue;
    chosen.push(c);
    used += cost;
  }
  chosen.sort((a, b) => a.file - b.file || a.order - b.order);

  const out: string[] = [];
  let lastFile = -1;
  for (const c of chosen) {
    if (c.file !== lastFile) {
      out.push(`--- KB: ${docs[c.file].filename || 'document'} (relevant excerpts) ---`);
      lastFile = c.file;
    }
    out.push(c.text);
  }
  return out.join('\n\n');
}
