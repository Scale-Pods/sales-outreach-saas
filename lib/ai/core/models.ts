/**
 * Which model answers a ScalePods AI turn. Prices per 1M tokens are in lib/ai/core/pricing.ts.
 *  - gpt-6-luna: everything by default. It reads screenshots and calls tools, and is given a little time
 *    to think on screenshots, files and "why isn't this working" checks.
 *  - claude-haiku-5-5: long copywriting when an Anthropic key is set, or when picked.
 * Both cost the same per token; no dearer model is used.
 */
import type { AiProvider } from '@/lib/email/ai-model-router';

export const ASSISTANT_MODELS = {
  fast: 'gpt-6-luna',
  claude: 'claude-haiku-5-5',
} as const;

export interface AssistantSelection {
  provider: AiProvider;
  model: string;
  /** how long the model may think; OpenAI only */
  effort: 'none' | 'low';
  reason: string;
}

/** Someone saying something is wrong, not asking how a feature works. */
const PROBLEM_RE =
  /\b(why|wht|y)\s+(is|are|did|does|do|didn'?t|isn'?t|aren'?t|won'?t|wasn'?t|weren'?t|can'?t|cannot|hasn'?t|haven'?t|no|not|my|this|that|the|ai|it)\b|\bnot\s+(replying|responding|answering|sending|sent|working|going|delivering|delivered|receiving|connecting|connected|showing|loading)\b|\b(didn'?t|doesn'?t|don'?t|won'?t|isn'?t|aren'?t|can'?t|cannot|never|stopped)\s+(repl|respond|answer|send|sending|work|working|go|going|deliver|connect|load|show|receiv)\w*|\bno\s+(reply|replies|response|answer)\b|\b(failed|failing|stuck|broken|missing)\b|\b(problem|issue)\s+with\b/i;

export function describesProblem(message: string): boolean {
  return PROBLEM_RE.test(String(message || ''));
}

const COPY_RE = /\b(write|rewrite|draft|generate|craft)\b.{0,60}\b(sequence|campaign|cold\s+email|follow[- ]?ups?|subsequence|variants?|subject\s+lines?)\b/i;

export function selectAssistantModel(params: {
  message: string;
  attachments?: Array<{ kind?: string }>;
  preferred?: string | null;
  /** the 0-credit tier always runs on the cheapest model */
  free?: boolean;
  /** this turn continues a live check from the turn before */
  followUp?: boolean;
}): AssistantSelection {
  const attachments = params.attachments || [];
  const hasFile = attachments.some((a) => a.kind === 'image' || a.kind === 'document');
  const hasAnthropic = Boolean(process.env.ANTHROPIC_API_KEY?.trim());

  // thinking costs a few more output tokens and some speed, so only where the answer needs working out
  const needsThought = hasFile || Boolean(params.followUp) || describesProblem(params.message);
  const luna = (reason: string): AssistantSelection => ({
    provider: 'openai',
    model: ASSISTANT_MODELS.fast,
    effort: needsThought && !params.free ? 'low' : 'none',
    reason,
  });
  const haiku = (reason: string): AssistantSelection => ({ provider: 'anthropic', model: ASSISTANT_MODELS.claude, effort: 'low', reason });

  if (params.free) return luna('free_chat');
  if (params.preferred === ASSISTANT_MODELS.claude && hasAnthropic) return haiku('picked');
  if (params.preferred === ASSISTANT_MODELS.fast) return luna('picked');

  if (hasFile) return luna('screenshot_or_file');
  if (needsThought) return luna('diagnosis');
  if (hasAnthropic && COPY_RE.test(params.message || '')) return haiku('copywriting');
  return luna('quick');
}
