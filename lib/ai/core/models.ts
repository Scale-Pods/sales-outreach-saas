/**
 * Which model answers a ScalePods AI turn. Prices per 1M tokens are in lib/ai/core/pricing.ts.
 *  - gpt-6-luna: quick questions and how-tos (reads images too).
 *  - gpt-6.1-terra: screenshots, files and "why isn't this working" checks.
 *  - claude-haiku-5-5: long copywriting, when an Anthropic key is set, or when picked.
 */
import type { AiProvider } from '@/lib/email/ai-model-router';

export const ASSISTANT_MODELS = {
  fast: 'gpt-6-luna',
  smart: 'gpt-6.1-terra',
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

  if (params.free) return { provider: 'openai', model: ASSISTANT_MODELS.fast, effort: 'none', reason: 'free_chat' };

  if (params.preferred === ASSISTANT_MODELS.smart) return { provider: 'openai', model: ASSISTANT_MODELS.smart, effort: 'low', reason: 'picked' };
  if (params.preferred === ASSISTANT_MODELS.fast) return { provider: 'openai', model: ASSISTANT_MODELS.fast, effort: 'none', reason: 'picked' };
  // Claude is only used for text turns here: screenshots go to the OpenAI models
  if (params.preferred === ASSISTANT_MODELS.claude && hasAnthropic && !attachments.some((a) => a.kind === 'image')) {
    return { provider: 'anthropic', model: ASSISTANT_MODELS.claude, effort: 'low', reason: 'picked' };
  }

  if (hasFile) return { provider: 'openai', model: ASSISTANT_MODELS.smart, effort: 'low', reason: 'screenshot_or_file' };
  if (params.followUp || describesProblem(params.message)) {
    return { provider: 'openai', model: ASSISTANT_MODELS.smart, effort: 'low', reason: 'diagnosis' };
  }
  if (hasAnthropic && COPY_RE.test(params.message || '')) {
    return { provider: 'anthropic', model: ASSISTANT_MODELS.claude, effort: 'low', reason: 'copywriting' };
  }
  return { provider: 'openai', model: ASSISTANT_MODELS.fast, effort: 'none', reason: 'quick' };
}
