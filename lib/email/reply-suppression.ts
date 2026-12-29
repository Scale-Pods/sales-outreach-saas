import { createAdminClient } from './supabase/admin';
import { dispatchWebhookNonBlocking } from './supabase-webhooks';
import { stripQuotedHistoryAndSignature, withoutQuotedHistory } from './notification-template';
import { removeListFooterText } from './system-mail';
import { noteContactEvent } from '@/lib/outreach/contact';
import { clientStore } from '@/lib/outreach/store';

export function isPlatformSystemMailer(email: string | null | undefined): boolean {
  const clean = String(email || '').toLowerCase().trim();
  if (!clean) return false;
  const configured = String(process.env.SYSTEM_MAIL_FROM || 'automation@scalepods.co')
    .toLowerCase()
    .trim();
  return clean === configured || clean === 'automation@scalepods.co';
}

export function isMachineGeneratedInbound(params: {
  fromEmail?: string | null;
  subject?: string | null;
  body?: string | null;
  headers?: Record<string, string | undefined>;
  isAutoReplyProb?: number | null;
  isBounce?: boolean;
}): boolean {
  if (params.isBounce) return true;
  if (isPlatformSystemMailer(params.fromEmail)) return true;
  if ((params.isAutoReplyProb ?? 0) >= 0.75) return true;
  if (
    detectRfcAutoReply({
      fromEmail: params.fromEmail,
      subject: params.subject,
      body: params.body,
      headers: params.headers,
    })
  ) {
    return true;
  }
  return false;
}

export const REPLY_OPTOUT_SUPPRESS_MIN_CONFIDENCE = (() => {
  const parsed = Number(process.env.REPLY_OPTOUT_SUPPRESS_MIN_CONFIDENCE);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1 ? parsed : 0.95;
})();

const EXPLICIT_OPTOUT_PATTERNS: RegExp[] = [
  // English
  /\bunsubscribe\b/i,
  /\bopt[\s-]?out\b/i,
  /\bremove\s+(?:me|my\s+email|us)\b/i,
  /\btake\s+(?:me|us)\s+off\b/i,
  /\bstop\s+(?:emailing|messaging|contacting|sending)\b/i,
  /\bdo\s+not\s+(?:email|contact|message)\s+(?:me|us)\b/i,
  /\bdon'?t\s+(?:email|contact|message)\s+(?:me|us)\b/i,
  /\bno\s+more\s+emails?\b/i,
  // "please stop by our office" is an invitation, not an opt-out
  /\bplease\s+stop\b(?!\s+(?:by|over|in|at)\b)/i,
  // Spanish
  /\bdar(?:me)?\s+de\s+baja\b/i,
  /\bcancelar\s+suscripci[oó]n\b/i,
  /\bno\s+(?:me\s+)?env[ií]e[ns]?\s+m[aá]s\b/i,
  /\belimin(?:a|e)\s+mi\s+correo\b/i,
  /\bdejar\s+de\s+recibir\b/i,
  // Hindi (Devanagari + Hinglish)
  /सदस्यता\s*समाप्त/,
  /ईमेल\s*(?:बंद|मत\s*भेज)/,
  /\bhata\s+do\b/i,
  /\bmat\s+bhejo\b/i,
  /\bband\s+karo\b/i,
  /\bunsubscribe\s+kar/i,
];

/**
 * Checks whether the *new* inbound body (with quoted history, signatures, and
 * our own unsubscribe footer stripped) contains an explicit opt-out phrase.
 */
export function hasExplicitOptOutPhrase(rawInboundBody: string | null | undefined): {
  matched: boolean;
  matchedPhrase: string | null;
  strippedText: string;
} {
  // Footers of mailing lists and services ("unsubscribe here https://...") are
  // not the sender asking to opt out.
  const strippedText = removeListFooterText(stripQuotedHistoryAndSignature(rawInboundBody).excerpt);
  if (!strippedText) {
    return { matched: false, matchedPhrase: null, strippedText: '' };
  }
  for (const re of EXPLICIT_OPTOUT_PATTERNS) {
    const m = strippedText.match(re);
    if (m) {
      return { matched: true, matchedPhrase: m[0], strippedText };
    }
  }
  return { matched: false, matchedPhrase: null, strippedText };
}

/**
 * Defence-in-depth gate for auto-suppressing a prospect as `unsubscribe`:
 * requires `intent === 'unsubscribe'`, `confidence >= REPLY_OPTOUT_SUPPRESS_MIN_CONFIDENCE`,
 * AND an explicit opt-out phrase in the stripped new inbound text.
 */
export function evaluateOptOutSuppressionGate(params: {
  crmIntent: string;
  isUnsubscribeIntent?: boolean;
  confidence?: number | null;
  inboundBody?: string | null;
}): {
  isOptOutIntent: boolean;
  allowed: boolean;
  reason?: string;
  matchedPhrase?: string | null;
} {
  const normalizedIntent = String(params.crmIntent || '').toLowerCase().trim();
  const isOptOutIntent = normalizedIntent === 'unsubscribe' || Boolean(params.isUnsubscribeIntent);
  if (!isOptOutIntent) {
    return { isOptOutIntent: false, allowed: false };
  }

  const conf = typeof params.confidence === 'number' && Number.isFinite(params.confidence) ? params.confidence : 0;
  if (conf < REPLY_OPTOUT_SUPPRESS_MIN_CONFIDENCE) {
    return {
      isOptOutIntent: true,
      allowed: false,
      reason: `unsubscribe_confidence_below_threshold:${conf.toFixed(2)}<${REPLY_OPTOUT_SUPPRESS_MIN_CONFIDENCE.toFixed(2)}`,
    };
  }

  const phraseCheck = hasExplicitOptOutPhrase(params.inboundBody);
  if (!phraseCheck.matched) {
    return {
      isOptOutIntent: true,
      allowed: false,
      reason: 'unsubscribe_missing_explicit_optout_phrase_in_new_text',
    };
  }

  return {
    isOptOutIntent: true,
    allowed: true,
    matchedPhrase: phraseCheck.matchedPhrase,
  };
}

export const AUTO_SUPPRESSABLE_CRM_STATUSES = [
  'unsubscribe',
  'wrong_person',
  'not_interested',
  'lost',
] as const;

const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
]);

/**
 * Shared RFC header & OOO/auto-reply detector used across reply sync,
 * auto-suppression, and AI Reply Agent.
 */
export function detectRfcAutoReply(params: {
  fromEmail?: string | null;
  subject?: string | null;
  body?: string | null;
  headers?: Record<string, string | undefined>;
}): boolean {
  const from = String(params.fromEmail || '').toLowerCase();
  if (/^(no-?reply|donotreply|mailer-daemon|postmaster|auto-?reply)@/i.test(from)) {
    return true;
  }

  const hdrs = params.headers || {};
  for (const [rawKey, rawVal] of Object.entries(hdrs)) {
    const k = rawKey.toLowerCase();
    const v = String(rawVal || '').toLowerCase().trim();
    // Gmail sync passes '' for headers the message doesn't have. An absent header says nothing:
    // reading it as "not 'no'" made every reply in a Google inbox look like an auto-reply.
    if (!v) continue;
    if (k === 'auto-submitted' && !/^no\b/.test(v)) return true;
    if (k === 'x-autoreply' && (v === 'yes' || v === 'true' || v === '1')) return true;
    if (k === 'precedence' && /\b(bulk|auto_reply|junk|list)\b/.test(v)) return true;
    if (k === 'x-auto-response-suppress' && v.length > 0) return true;
  }

  const text = `${params.subject || ''}\n${withoutQuotedHistory(params.body)}`.toLowerCase();
  return /\b(automatic reply|auto-?reply|automated response|do not reply to this email|this is an automated message)\b/i.test(
    text
  );
}

export function detectOooText(params: {
  subject?: string | null;
  body?: string | null;
  detectedIntent?: string | null;
}): boolean {
  if (params.detectedIntent === 'out_of_office') return true;
  const text = `${params.subject || ''}\n${withoutQuotedHistory(params.body)}`.toLowerCase();
  return /\b(out of office|ooo|away from (?:my )?desk|on vacation|on leave|returning on|back in the office|limited access to email)\b/i.test(
    text
  );
}

export interface AutoSuppressionResult {
  suppressed: boolean;
  blocklisted: boolean;
  autoReplyStopped: boolean;
  companyStoppedCount: number;
  matchedStatus?: string;
  needsReview?: boolean;
  reviewReason?: string;
}

/**
 * Shared enforcement helper for campaign-level Auto-Suppression & Reply Rules
 * driven by `gemini-decision-1` inbound triage across reply sync & AI Reply Agent.
 */
export async function enforceCampaignAutoSuppression(params: {
  workspaceId: string;
  campaignId: string;
  campaignLeadId: string;
  prospectEmail: string;
  crmIntent: string;
  isUnsubscribeIntent?: boolean;
  confidence?: number;
  inboundBody?: string;
  isAutoReplyProb?: number;
  isHeaderAutoReply?: boolean;
  nowIso?: string;
}): Promise<AutoSuppressionResult> {
  const admin = createAdminClient();
  const nowIso = params.nowIso || new Date().toISOString();
  const cleanEmail = (params.prospectEmail || '').toLowerCase().trim();
  const rawIntent = String(params.crmIntent || 'lead').toLowerCase().trim();
  // "No longer at company" is stored and suppressed as wrong_person.
  const normalizedIntent = rawIntent === 'no_longer_at_company' ? 'wrong_person' : rawIntent;

  const { data: campaign } = await admin
    .from('campaigns')
    .select(
      'id, name, auto_suppress_crm_statuses, auto_blocklist_on_suppress, stop_on_auto_reply, stop_company_on_reply'
    )
    .eq('id', params.campaignId)
    .eq('workspace_id', params.workspaceId)
    .maybeSingle();

  const suppressStatuses: string[] = Array.isArray(campaign?.auto_suppress_crm_statuses)
    ? campaign.auto_suppress_crm_statuses.map((s: string) => String(s).toLowerCase().trim())
    : ['unsubscribe'];

  const effectiveIntent =
    params.isUnsubscribeIntent && !suppressStatuses.includes(normalizedIntent)
      ? 'unsubscribe'
      : normalizedIntent;

  const isHardUnsub = effectiveIntent === 'unsubscribe' || Boolean(params.isUnsubscribeIntent);
  if (isHardUnsub) {
    const gate = evaluateOptOutSuppressionGate({
      crmIntent: effectiveIntent,
      isUnsubscribeIntent: params.isUnsubscribeIntent,
      confidence: params.confidence,
      inboundBody: params.inboundBody,
    });
    if (!gate.allowed) {
      return {
        suppressed: false,
        blocklisted: false,
        autoReplyStopped: false,
        companyStoppedCount: 0,
        needsReview: true,
        reviewReason: gate.reason || 'unsubscribe_needs_review',
      };
    }
  }

  const matchesSuppressRule = isHardUnsub || suppressStatuses.includes(effectiveIntent);

  let suppressed = false;
  let blocklisted = false;
  let autoReplyStopped = false;
  let companyStoppedCount = 0;

  // 1. Suppress matching lead in campaign + optional global_blocklist insert
  if (matchesSuppressRule) {
    suppressed = true;
    const targetCrmStatus =
      effectiveIntent === 'wrong_person' ||
      effectiveIntent === 'not_interested' ||
      effectiveIntent === 'lost' ||
      effectiveIntent === 'unsubscribe'
        ? effectiveIntent
        : 'unsubscribe';

    await admin
      .from('campaign_leads')
      .update({
        crm_status: targetCrmStatus,
        status: 'unsubscribed',
        unsubscribed_at: nowIso,
        next_send_at: null,
        dispatch_lock_until: null,
        updated_at: nowIso,
      })
      .eq('id', params.campaignLeadId)
      .eq('workspace_id', params.workspaceId);

    const shouldBlocklist = campaign ? campaign.auto_blocklist_on_suppress !== false : true;
    if (shouldBlocklist && cleanEmail) {
      const reason = isHardUnsub
        ? 'auto_suppressed_by_gemini_decision_1:reply_optout'
        : `auto_suppressed_by_gemini_decision_1:${targetCrmStatus}`;

      const { error: blkErr } = await admin.from('global_blocklist').upsert(
        {
          workspace_id: params.workspaceId,
          value: cleanEmail,
          type: 'email',
          reason,
          // An earlier re-subscribe on this address must not cancel the new block.
          resubscribed_at: null,
          ...(isHardUnsub ? { source: 'reply_optout' } : {}),
        },
        { onConflict: 'workspace_id,value' }
      );
      if (!blkErr) {
        blocklisted = true;
      } else {
        // Fallback if remote DB hasn't added 'reply_optout' to global_blocklist_source_check or older reason constraint
        const { error: fallbackErr } = await admin
          .from('global_blocklist')
          .upsert(
            {
              workspace_id: params.workspaceId,
              value: cleanEmail,
              type: 'email',
              reason,
              resubscribed_at: null,
            },
            { onConflict: 'workspace_id,value' }
          );
        if (!fallbackErr) {
          blocklisted = true;
        } else {
          await admin
            .from('global_blocklist')
            .upsert(
              {
                workspace_id: params.workspaceId,
                value: cleanEmail,
                type: 'email',
                reason: 'unsubscribed',
                resubscribed_at: null,
              },
              { onConflict: 'workspace_id,value' }
            );
          blocklisted = true;
        }
      }
    }

    // They asked to stop: that goes for every channel, not only this campaign.
    if (isHardUnsub && cleanEmail) {
      await noteContactEvent(clientStore(admin), {
        workspaceId: params.workspaceId,
        channel: 'email',
        kind: 'opt_out',
        email: cleanEmail,
        campaignId: params.campaignId,
        at: nowIso,
      });
    }

    dispatchWebhookNonBlocking(params.workspaceId, 'email.unsubscribed', {
      lead_id: params.campaignLeadId,
      campaign_id: params.campaignId,
      email: cleanEmail,
      reason: `auto_suppressed_by_gemini_decision_1:${targetCrmStatus}`,
    });
  }

  // 2. Stop on OOO / Auto-Reply if enabled
  const isAutoReply =
    Boolean(params.isHeaderAutoReply) ||
    (params.isAutoReplyProb ?? 0) >= 0.75 ||
    normalizedIntent === 'out_of_office';
  if (!suppressed && campaign?.stop_on_auto_reply === true && isAutoReply) {
    autoReplyStopped = true;
    await admin
      .from('campaign_leads')
      .update({
        status: 'auto_replied',
        next_send_at: null,
        dispatch_lock_until: null,
        updated_at: nowIso,
      })
      .eq('id', params.campaignLeadId)
      .eq('workspace_id', params.workspaceId);
  }

  // 3. Stop entire company domain in this campaign if enabled and domain is corporate
  if (campaign?.stop_company_on_reply === true && cleanEmail.includes('@')) {
    const domain = cleanEmail.split('@')[1];
    if (domain && !FREE_WEBMAIL_DOMAINS.has(domain)) {
      const { data: sameDomainLeads } = await admin
        .from('campaign_leads')
        .select('id, leads!inner(email)')
        .eq('workspace_id', params.workspaceId)
        .eq('campaign_id', params.campaignId)
        .neq('id', params.campaignLeadId)
        .eq('status', 'pending')
        .ilike('leads.email', `%@${domain}`);

      const idsToStop = (sameDomainLeads || []).map((row: any) => row.id);
      if (idsToStop.length > 0) {
        await admin
          .from('campaign_leads')
          .update({
            status: 'unsubscribed',
            next_send_at: null,
            dispatch_lock_until: null,
            updated_at: nowIso,
          })
          .in('id', idsToStop)
          .eq('workspace_id', params.workspaceId);
        companyStoppedCount = idsToStop.length;
      }
    }
  }

  return {
    suppressed,
    blocklisted,
    autoReplyStopped,
    companyStoppedCount,
    matchedStatus: suppressed ? effectiveIntent : undefined,
  };
}

export const MINIMAL_STORED_HEADER_KEYS = [
  'auto-submitted',
  'precedence',
  'x-autoreply',
  'x-autorespond',
  'list-id',
  'list-unsubscribe',
  'content-type',
] as const;

const MINIMAL_HEADER_SET = new Set<string>(MINIMAL_STORED_HEADER_KEYS);

/**
 * Extracts ONLY the 7 classification-relevant RFC headers for `messages.headers_json`.
 * Never stores PII-heavy headers such as Received, Authentication-Results, From, To, or Subject.
 */
export function extractMinimalHeadersSubset(
  rawHeaders?: Record<string, string | string[] | undefined> | Map<string, any> | null
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawHeaders) return out;

  const entries: Array<[string, any]> =
    rawHeaders instanceof Map ? Array.from(rawHeaders.entries()) : Object.entries(rawHeaders);

  for (const [rawKey, rawVal] of entries) {
    const key = String(rawKey || '').trim().toLowerCase();
    if (!MINIMAL_HEADER_SET.has(key)) continue;
    let val = '';
    if (Array.isArray(rawVal)) {
      val = rawVal.map((v) => String(v ?? '')).join(', ').trim();
    } else if (rawVal && typeof rawVal === 'object' && typeof rawVal.text === 'string') {
      val = rawVal.text.trim();
    } else if (rawVal != null) {
      val = String(rawVal).trim();
    }
    if (!val) continue;
    out[key] = val.slice(0, 500);
  }
  return out;
}

export const DEFAULT_MACHINE_MAIL_SENDER_PATTERNS = [
  'jobalert',
  'job-alert',
  'jobs-noreply',
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'notifications',
  'notification',
  'newsletter',
  'digest',
  'mailer-daemon',
  'postmaster',
  'bounce',
  'bounces',
  'automated',
  'auto-reply',
  'autoreply',
] as const;

export function getMachineMailSenderPatterns(): string[] {
  const raw = String(process.env.MACHINE_MAIL_SENDER_PATTERNS || '').trim();
  if (!raw) return [...DEFAULT_MACHINE_MAIL_SENDER_PATTERNS];
  const parsed = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : [...DEFAULT_MACHINE_MAIL_SENDER_PATTERNS];
}

/**
 * Deterministic zero-LLM machine-mail prefilter.
 * Intended to run BEFORE any LLM call on non-campaign / unmatched inbound messages,
 * while campaign-thread messages still receive OOO / human classification.
 */
export function detectMachineMailPrefilterReason(params: {
  fromEmail?: string | null;
  subject?: string | null;
  headers?: Record<string, string | undefined> | null;
  isBounce?: boolean;
  isPlatformAlert?: boolean;
}): string | null {
  if (params.isPlatformAlert) return 'platform_alert';
  if (params.isBounce) return 'dsn_bounce';

  const hdrs = extractMinimalHeadersSubset(params.headers);
  if (hdrs['auto-submitted'] && hdrs['auto-submitted'].toLowerCase() !== 'no') {
    return 'rfc_auto_submitted';
  }
  if (hdrs['precedence'] && /\b(bulk|list|junk|auto_reply)\b/i.test(hdrs['precedence'])) {
    return 'rfc_precedence';
  }
  if (
    (hdrs['x-autoreply'] && /^(yes|true|1)$/i.test(hdrs['x-autoreply'])) ||
    (hdrs['x-autorespond'] && /^(yes|true|1)$/i.test(hdrs['x-autorespond']))
  ) {
    return 'rfc_autoreply';
  }
  if (hdrs['list-id']) return 'list_id';
  if (hdrs['list-unsubscribe']) return 'list_unsubscribe';
  if (hdrs['content-type'] && /(multipart\/report|delivery-status)/i.test(hdrs['content-type'])) {
    return 'dsn_report';
  }

  const from = String(params.fromEmail || '').trim().toLowerCase();
  if (from) {
    const [localPart = '', domainPart = ''] = from.split('@');
    const patterns = getMachineMailSenderPatterns();
    for (const pattern of patterns) {
      if (localPart.includes(pattern) || domainPart.startsWith(`${pattern}.`) || domainPart.includes(`.${pattern}.`)) {
        return 'sender_pattern';
      }
    }
  }

  const subj = String(params.subject || '').toLowerCase();
  if (
    /\b(delivery status notification|undeliverable:|mail delivery failed|returned mail)\b/i.test(subj)
  ) {
    return 'dsn_subject';
  }

  return null;
}
