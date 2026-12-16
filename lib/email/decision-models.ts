/**
 * Which Gemini Decisions model to call, newest first.
 *
 * gemini-decision-2 (released 2026-12-15, same $0.10 / 1M input tokens and the
 * same choice / noul / score question types) is the default. If it is not
 * available for the key, or errors, callers fall back to gemini-decision-1.
 * REPLY_AGENT_CLASSIFIER_MODEL (or DECISIONS_MODEL) can pin a specific
 * gemini-decision-* model.
 */
export type GeminiDecisionModel = 'gemini-decision-2' | 'gemini-decision-1';
export type OpenRouterDecisionModel = `google/${GeminiDecisionModel}`;

export const LATEST_DECISION_MODEL: GeminiDecisionModel = 'gemini-decision-2';
const FALLBACK_DECISION_MODEL: GeminiDecisionModel = 'gemini-decision-1';

function isDecisionModel(v: string): v is GeminiDecisionModel {
  return v === 'gemini-decision-2' || v === 'gemini-decision-1';
}

export function getDecisionModelCandidates(): GeminiDecisionModel[] {
  const pinned = (process.env.DECISIONS_MODEL || process.env.REPLY_AGENT_CLASSIFIER_MODEL || '')
    .trim()
    .replace(/^google\//, '');
  const first = isDecisionModel(pinned) ? pinned : LATEST_DECISION_MODEL;
  return first === FALLBACK_DECISION_MODEL ? [first] : [first, FALLBACK_DECISION_MODEL];
}

export function toOpenRouterModel(m: GeminiDecisionModel): OpenRouterDecisionModel {
  return `google/${m}`;
}
