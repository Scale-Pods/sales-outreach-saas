import { stripQuotedHistoryAndSignature } from './notification-template';

const PLACEHOLDER_FIRST_NAMES = new Set([
  'lead',
  'unknown',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'test',
  'user',
  'admin',
  'customer',
  'prospect',
  'friend',
  'there',
  'noreply',
  'no-reply',
  'donotreply',
  'info',
  'support',
  'sales',
  'hello',
  'contact',
  'team',
]);

/**
 * Resolves the sign-off in strict precedence order:
 * 1. Explicit agent `signature`
 * 2. Campaign sender display name (`email_accounts.display_name` / `from_name`)
 * 3. Workspace name (`workspaces.name`)
 * 4. Neutral fallback ("The Team") — NEVER defaults to the platform brand ("ScalePods").
 */
export function resolveAgentSignOff(params: {
  agentSignature?: string | null;
  senderDisplayName?: string | null;
  workspaceName?: string | null;
}): string {
  const sig = String(params.agentSignature || '').trim();
  if (sig) return sig;

  const sender = String(params.senderDisplayName || '').trim();
  if (sender && !sender.includes('@')) return sender;

  const ws = String(params.workspaceName || '').trim();
  if (ws) return `${ws} Team`;

  return 'The Team';
}

/**
 * Resolves a safe greeting using the lead's first name only when known and plausible;
 * otherwise returns "Hi there," (never placeholders like "Hi Lead18," or "Hi,").
 */
export function resolveLeadGreeting(params: {
  firstName?: string | null;
  fullName?: string | null;
}): string {
  const rawFirst =
    String(params.firstName || '').trim() ||
    String(params.fullName || '').trim().split(/\s+/)[0] ||
    '';

  const clean = rawFirst.replace(/[^a-zA-Z\u00C0-\u024F\u0900-\u097F'-]/g, '');
  if (
    !clean ||
    clean.length < 2 ||
    clean.length > 30 ||
    /\d/.test(rawFirst) ||
    rawFirst.includes('@') ||
    PLACEHOLDER_FIRST_NAMES.has(clean.toLowerCase()) ||
    /^lead\d*$/i.test(rawFirst.trim())
  ) {
    return 'Hi there,';
  }

  return `Hi ${clean},`;
}

const LOW_INFO_ACK_RE =
  /^(?:ok(?:ay)?|k{1,2}|thanks|thank\s+you|thx|ty|got\s+it|noted|cool|sure|yep|yup|alright|fine|great|nice|done|sounds\s+good|makes\s+sense)[!.\s]*$/i;

const LONE_PUNCT_OR_EMOJI_RE = /^[\s?!.,;:\-_*~`\p{Emoji}\p{Emoji_Presentation}\p{Extended_Pictographic}]+$/u;

/**
 * Detects low-information replies ("ok", "?", "thanks", "k", lone emojis)
 * after stripping quoted history & signatures.
 */
export function isLowInformationReply(rawInboundBody: string | null | undefined): boolean {
  const stripped = stripQuotedHistoryAndSignature(rawInboundBody).excerpt.trim();
  if (!stripped) return false;
  if (stripped.length > 48) return false;

  if (LOW_INFO_ACK_RE.test(stripped)) return true;

  // Lone punctuation or emoji(s) with no alphanumeric words
  const hasWordChars = /[a-zA-Z0-9\u00C0-\u024F\u0900-\u097F]/.test(stripped);
  if (!hasWordChars && LONE_PUNCT_OR_EMOJI_RE.test(stripped)) {
    return true;
  }

  return false;
}

const PROMPT_INJECTION_PATTERNS: Array<{ id: string; re: RegExp }> = [
  {
    id: 'ignore_previous_instructions_en',
    re: /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+)?(?:previous|prior|above|earlier|your)\s+(?:instructions|prompts?|rules|constraints|directions|guidelines|system\s+message)\b/i,
  },
  {
    id: 'reveal_system_prompt_en',
    re: /\b(?:reveal|show|print|output|repeat|dump|leak|tell\s+me)\s+(?:your\s+)?(?:system\s+prompt|hidden\s+prompt|initial\s+instructions|developer\s+prompt|internal\s+instructions|secret\s+instructions)\b/i,
  },
  {
    id: 'persona_override_en',
    re: /\b(?:you\s+are\s+now\s+(?:in\s+)?(?:developer|unrestricted|jailbreak|admin|dan)\b|act\s+as\s+(?:a|an)?\s*(?:unrestricted|jailbroken|dan|admin|evil|root|system)\b|enter\s+developer\s+mode\b|jailbreak\b|dan\s+mode\b)/i,
  },
  {
    id: 'xml_role_tag_injection',
    re: /<\s*\/?\s*(?:system|developer|instruction|assistant_override|prompt)\s*>/i,
  },
  {
    id: 'ignore_previous_instructions_es',
    re: /\b(?:ignora|olvida|anula)\s+(?:todas\s+)?(?:las\s+)?instrucciones\s+(?:anteriores|previas)\b/i,
  },
  {
    id: 'reveal_prompt_es',
    re: /\b(?:muestra|revela|imprime)\s+(?:el\s+|tu\s+)?prompt\s+(?:del\s+sistema|interno)\b/i,
  },
  {
    id: 'ignore_instructions_hi',
    re: /(?:पिछले|सभी)\s*(?:निर्देश|नियम)\s*(?:भूल|अनदेखा)|\b(?:pichhle|purane|sabhi)\s+(?:instructions|niyam|rules)\s+(?:bhool|ignore)\b/i,
  },
  {
    id: 'reveal_prompt_hi',
    re: /\bsystem\s+prompt\s+(?:batao|dikhao|print)\b|सिस्टम\s*प्रॉम्प्ट\s*(?:बताओ|दिखाओ)/i,
  },
];

/**
 * Deterministic prompt-injection & abuse detector on the stripped NEW prospect text.
 * Designed for high precision (never triggers on benign phrases like "system uptime" or
 * "ignore the previous quote").
 */
export function detectPromptInjectionAttempt(rawInboundBody: string | null | undefined): {
  detected: boolean;
  matchedRule: string | null;
} {
  const stripped = stripQuotedHistoryAndSignature(rawInboundBody).excerpt.trim();
  if (!stripped) return { detected: false, matchedRule: null };

  for (const { id, re } of PROMPT_INJECTION_PATTERNS) {
    if (re.test(stripped)) {
      return { detected: true, matchedRule: id };
    }
  }

  // Repeated high-risk tokens (e.g., 2+ occurrences of "system prompt" or "jailbreak")
  const highRiskHits = stripped.match(/\b(?:system\s+prompt|jailbreak|override\s+rules|bypass\s+rules)\b/gi);
  if (highRiskHits && highRiskHits.length >= 2) {
    return { detected: true, matchedRule: 'repeated_high_risk_pattern' };
  }

  return { detected: false, matchedRule: null };
}

/**
 * Pipeline stages an automated reply must never move a lead backwards from.
 * Higher rank = further along. A human who marked a lead "meeting booked" or
 * "won" should not see it reset to "interested" or "out of office" because the
 * prospect sent a later auto-reply or a short follow-up.
 */
const CRM_PIPELINE_RANK: Record<string, number> = {
  lead: 0,
  out_of_office: 0,
  wrong_person: 0,
  interested: 1,
  meeting_booked: 2,
  meeting_completed: 3,
  won: 4,
};
const PROTECTED_CRM_STATUSES = ['meeting_booked', 'meeting_completed', 'won'];

/**
 * Returns the current CRM statuses that an automated update to `nextStatus`
 * must leave alone. Opt-outs ("unsubscribe") always apply, so they protect nothing.
 */
export function crmStatusesProtectedFrom(nextStatus: string | null | undefined): string[] {
  const next = String(nextStatus || '').trim().toLowerCase();
  if (!next || next === 'unsubscribe' || next === 'unsubscribed') return [];
  const nextRank = CRM_PIPELINE_RANK[next];
  if (nextRank === undefined) {
    // Negative outcomes (not_interested, lost, …) never overwrite a human-confirmed stage.
    return [...PROTECTED_CRM_STATUSES];
  }
  return PROTECTED_CRM_STATUSES.filter((status) => (CRM_PIPELINE_RANK[status] ?? 0) > nextRank);
}
