/** The Unibox sorter's answer in the shape the Reply Agent takes. Used by reply sync and "Test your agent". */
import type { classifyUniboxMessage } from './decision-engine';
import type { InboundTriageResult } from './reply-classifier';

export function agentTriageFrom(sorted: Awaited<ReturnType<typeof classifyUniboxMessage>>): InboundTriageResult & { reasoning: string } {
  return {
    crm_intent: (sorted.crm_intent === 'newsletter_or_system' ? 'lead' : sorted.crm_intent) as any,
    confidence: sorted.confidence,
    probabilities: sorted.probabilities,
    is_auto_reply_prob: sorted.is_auto_reply_prob,
    needs_escalation_prob: sorted.needs_escalation_prob,
    urgency_score: sorted.urgency_score,
    classifier_model: sorted.classifier_model as any,
    input_tokens: sorted.input_tokens,
    detected_intent: (sorted.legacy_crm_status === 'unsubscribe' ? 'not_interested' : sorted.legacy_crm_status) as any,
    confidence_score: sorted.confidence,
    is_unsubscribe_intent: sorted.is_unsubscribe_intent,
    reasoning: `Pre-synced via ${sorted.classifier_model} (intent=${sorted.crm_intent}, conf=${sorted.confidence.toFixed(2)})`,
  };
}
