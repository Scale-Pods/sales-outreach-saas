/**
 * Deterministic Zero-Cost Intent Tier Classifier (PR 2)
 *
 * Classifies every incoming turn synchronously with 0 LLM cost as either:
 *  - `free_chat`: Greetings, Help Center Q&A, troubleshooting guidance, credit/billing questions,
 *    and safe in-app navigation (strictly restricted to `free` tools: KB search + navigation).
 *  - `metered_agent`: Attachments present, explicit metered confirmation, live workspace queries,
 *    campaign/inbox mutations, or outbound copy/sequence generation.
 */

import { describesProblem } from './models';

export type ClassifiedIntentTier = 'free_chat' | 'metered_agent';

export interface IntentClassificationInput {
  message: string;
  attachments?: Array<{ kind?: string }>;
  confirmMetered?: boolean;
  /** the turn before read the workspace's own data */
  followsLiveCheck?: boolean;
}

export interface IntentClassificationResult {
  tier: ClassifiedIntentTier;
  reason: string;
  confidence: number;
}

const GREETING_RE =
  /^(hi|hii+|hello|hey|yo|hiya|good\s+(morning|afternoon|evening)|thanks|thank\s+you|thx|ok|okay|got\s+it|cool|awesome|cheers)[!.?\s]*$/i;

const HOWTO_OR_CONCEPT_PREFIX_RE =
  /^(how\s+(do|can|should|to)\b|what\s+(is|are|does)\b|where\s+(is|are|do|can)\b|when\s+(should|does)\b|can\s+you\s+explain\b|explain\b|tell\s+me\s+about\b|take\s+me\s+to\b|go\s+to\b|navigate\s+to\b|open\s+(the\s+)?(settings|billing|credentials|unibox|leads|reports|analytics|blocklist|campaigns|accounts|fleet)\b)/i;

const EXPLICIT_MY_WORKSPACE_RE =
  /\b(my|our)\s+(campaign|campaigns|email\s+account|email\s+accounts|connected\s+(email\s+)?accounts?|accounts?|inbox|inboxes|unibox|lead|leads|worker|workers|subsequence|subsequences|reply\s+agent|agents?|drafts?|deals?|tasks?|credits?)\b/i;

const WORKSPACE_INSPECTION_RE =
  /\b(check|audit|inspect|diagnose|list|fetch|pull|summarize|show(\s+me)?|count|analyze|troubleshoot)\s+(my|our|the\s+workspace|all|active|paused|recent)?\s*(campaign|campaigns|connected\s+(email\s+)?accounts?|email\s+accounts?|accounts?|inboxes?|unibox|leads?|worker|workers|heartbeat|analytics|bounce\s+rate|crm|replies|thread|threads|quota|quotas|health)\b/i;

const NAMED_CAMPAIGN_OR_INBOX_INSPECTION_RE =
  /\b(why\s+(did|is|are|was)\s+(my\s+)?campaign\b|status\s+of\s+campaign\b|analytics\s+for\b|how\s+many\s+leads\b|who\s+replied\b|draft\s+(a\s+)?reply\s+to\b|reply\s+to\s+thread\b)/i;

const COPY_OR_SEQUENCE_GEN_RE =
  /\b(write|generate|draft|create|build|rewrite|craft)\s+(me\s+)?(a\s+|an\s+|the\s+)?(\d+[- ]?step\s+)?(cold\s+(email|outreach|sequence)|sequence|follow[- ]?up|subsequence|email\s+campaign|campaign\s+copy|outreach\s+campaign|variants?|ab\s+test|subject\s+lines?|reply)\b/i;

const IMPERATIVE_MUTATION_RE =
  /^(pause|resume|activate|deactivate|start|stop|update|change|modify|set|enable|disable|assign|remove|delete|add|blocklist|move|create)\b/i;

const INLINE_MUTATION_RE =
  /\b(pause|resume|activate|deactivate)\s+(the\s+)?(campaign|inbox|email\s+account|account|subsequence|agent)\b|\b(update|change|set)\s+(the\s+)?(send_window|send_window_start|send_window_end|daily_limit|daily_send_limit|timezone|bounce_rate_threshold|stop_on_reply)\b|\b(add|move)\s+.*\b(to\s+(the\s+)?(global\s+)?blocklist|to\s+campaign)\b/i;

// WhatsApp, Outreach and CRM asks that need this workspace's own data or prepare a draft
const CROSS_CHANNEL_RE =
  /\b(my|our|this|that|the\s+last|the\s+latest)\s+(whatsapp\s+(campaigns?|templates?|results?|replies)|email\s+campaigns?|outreach(es)?|pipeline)\b|\bhow\s+(did|is|are|was|were)\s+.{0,60}\b(campaigns?|outreach)\b|\b(create|prepare|build|set\s+up|make|draft|plan)\b.{0,60}\b(whatsapp\s+(campaign|follow[- ]?up|sequence)|outreach|campaign\s+for)\b|\b(move|mark|set)\b.{0,60}\b(meeting\s+(booked|completed|done)|proposal\s+sent|won|lost|interested|deal|stage)\b/i;

const TROUBLESHOOT_FREE_CHAT_RE =
  /\b(didn['’]?t\s+receive|not\s+receiving|not\s+in\s+spam|not\s+arriving|missing\s+email|how\s+do\s+ai\s+credits\s+work|free\s+chat\s+limit|list[- ]unsubscribe|rfc\s*8058|setup\s+vapi|set\s+up\s+vapi|apple\s+mpp)\b/i;

export function classifyIntentTier(input: IntentClassificationInput): IntentClassificationResult {
  const attachments = input.attachments || [];
  if (attachments.length > 0) {
    return {
      tier: 'metered_agent',
      reason: 'attachment_present',
      confidence: 1.0,
    };
  }

  if (input.confirmMetered === true) {
    return {
      tier: 'metered_agent',
      reason: 'explicit_metered_confirmation',
      confidence: 1.0,
    };
  }

  const msg = String(input.message || '').trim();
  if (!msg || GREETING_RE.test(msg)) {
    return {
      tier: 'free_chat',
      reason: 'greeting_or_empty',
      confidence: 0.99,
    };
  }

  const startsAsHowToOrNav = HOWTO_OR_CONCEPT_PREFIX_RE.test(msg);

  // Explicit how-to, navigation, and conceptual queries stay free UNLESS they demand live inspection/drafting
  if (startsAsHowToOrNav) {
    if (
      NAMED_CAMPAIGN_OR_INBOX_INSPECTION_RE.test(msg) ||
      WORKSPACE_INSPECTION_RE.test(msg)
    ) {
      return {
        tier: 'metered_agent',
        reason: 'live_workspace_inspection',
        confidence: 0.92,
      };
    }
    return {
      tier: 'free_chat',
      reason: 'product_howto_or_navigation',
      confidence: 0.95,
    };
  }

  // "why didn't they get a reply?" needs their own settings and chats, not a general guide
  if (describesProblem(msg)) {
    return {
      tier: 'metered_agent',
      reason: 'problem_report',
      confidence: 0.9,
    };
  }

  if (input.followsLiveCheck) {
    return {
      tier: 'metered_agent',
      reason: 'follow_up_to_live_check',
      confidence: 0.8,
    };
  }

  if (CROSS_CHANNEL_RE.test(msg)) {
    return {
      tier: 'metered_agent',
      reason: 'cross_channel_workspace',
      confidence: 0.9,
    };
  }

  // Copywriting & sequence generation
  if (COPY_OR_SEQUENCE_GEN_RE.test(msg)) {
    return {
      tier: 'metered_agent',
      reason: 'copy_or_sequence_generation',
      confidence: 0.94,
    };
  }

  // Live workspace inspection
  if (
    WORKSPACE_INSPECTION_RE.test(msg) ||
    NAMED_CAMPAIGN_OR_INBOX_INSPECTION_RE.test(msg) ||
    (EXPLICIT_MY_WORKSPACE_RE.test(msg) && !TROUBLESHOOT_FREE_CHAT_RE.test(msg))
  ) {
    return {
      tier: 'metered_agent',
      reason: 'live_workspace_inspection',
      confidence: 0.93,
    };
  }

  // Explicit mutations
  if (IMPERATIVE_MUTATION_RE.test(msg) || INLINE_MUTATION_RE.test(msg)) {
    return {
      tier: 'metered_agent',
      reason: 'workspace_mutation_or_proposal',
      confidence: 0.94,
    };
  }

  // Generic product troubleshooting / KB questions default to free_chat
  return {
    tier: 'free_chat',
    reason: TROUBLESHOOT_FREE_CHAT_RE.test(msg)
      ? 'product_troubleshooting_kb'
      : 'general_product_guidance',
    confidence: 0.85,
  };
}
