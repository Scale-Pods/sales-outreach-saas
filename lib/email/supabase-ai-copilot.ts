/**
 * ScalePods AI Reply Copilot & Auto-Triage Engine (Supabase Edition)
 *
 * Implements:
 * 1. classifyInboundReply: Classifies intent with structured JSON and prompt-injection defense.
 * 2. generateReplyDraft: Contextual draft generator respecting workspace tone & booking link.
 * 3. Fallback/Mock Mode: Deterministic heuristics when AI_TEST_MOCK=true or no API key present.
 * 4. Multi-tenant RLS settings and drafts persistence.
 */

import { createAdminClient } from './supabase/admin';
import {
  classifyInboundReply,
  heuristicTriageReply,
  mapTriageIntentToLegacyIntent,
  type InboundTriageResult,
  type LegacyCrmIntent,
  type TriageIntent,
} from './reply-classifier';
import { emailLlmFetch } from '@/lib/email/ai-budget';
import { buildThreadHistoryForPrompt } from './ai-context';
import { detectPromptInjectionAttempt } from './reply-agent-guards';

export {
  classifyInboundReply,
  heuristicTriageReply,
  type InboundTriageResult,
  type TriageIntent,
};

export type DetectedIntent = LegacyCrmIntent;

export interface ClassificationResult {
  detected_intent: DetectedIntent;
  confidence_score: number; // 0.00 to 1.00
  is_unsubscribe_intent: boolean;
  reasoning: string;
}

export interface WorkspaceAiSettings {
  workspace_id: string;
  company_name: string | null;
  offer_summary: string | null;
  tone_guidelines: string | null;
  booking_link: string | null;
  auto_classify_enabled: boolean;
  classify_confidence_threshold: number;
  auto_reply_mode: 'off' | 'draft_only' | 'autopilot';
  max_autopilot_replies_per_thread: number;
  updated_at?: string;
}

export interface AiReplyDraft {
  id: string;
  workspace_id: string;
  thread_key: string;
  campaign_lead_id: string | null;
  trigger_message_id: string | null;
  detected_intent: DetectedIntent | null;
  confidence_score: number | null;
  is_unsubscribe_intent: boolean;
  tone: string;
  suggested_body: string;
  status: 'pending' | 'approved' | 'edited' | 'discarded' | 'auto_sent';
  model_used: string | null;
  classifier_model?: string | null;
  draft_model?: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  created_at: string;
}

export const DEFAULT_AI_SETTINGS: Omit<WorkspaceAiSettings, 'workspace_id'> = {
  // Customer-facing copy must never default to another company's name, pitch
  // or booking link: unset fields stay null and drafts simply leave them out.
  company_name: null,
  offer_summary: null,
  tone_guidelines: 'Concise, helpful, human B2B tone. No fluff.',
  booking_link: null,
  auto_classify_enabled: true,
  classify_confidence_threshold: 0.8,
  auto_reply_mode: 'draft_only',
  max_autopilot_replies_per_thread: 1,
};

/** Legacy rows were seeded with the vendor's own pitch; treat those as unset. */
const LEGACY_VENDOR_DEFAULTS = new Set([
  'ScalePods',
  'B2B Sales Outreach Automation & Dedicated Lead Generation Engines',
  'https://cal.com/scalepods/demo',
]);

function cleanSetting(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || LEGACY_VENDOR_DEFAULTS.has(trimmed)) return null;
  return trimmed;
}

/** Only an https link may be put in front of a prospect. */
export function safeBookingLink(value: unknown): string | null {
  const v = cleanSetting(value);
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Retrieves AI settings for a workspace, inserting defaults if not yet created.
 */
export async function getWorkspaceAiSettings(
  workspaceId: string
): Promise<WorkspaceAiSettings> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('workspace_ai_settings')
    .select('*')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (error) {
    console.warn('Error fetching workspace_ai_settings, using defaults:', error.message);
  }

  if (data) {
    return {
      workspace_id: data.workspace_id,
      company_name: cleanSetting(data.company_name),
      offer_summary: cleanSetting(data.offer_summary),
      tone_guidelines: cleanSetting(data.tone_guidelines) ?? DEFAULT_AI_SETTINGS.tone_guidelines,
      booking_link: safeBookingLink(data.booking_link),
      auto_classify_enabled: data.auto_classify_enabled ?? true,
      classify_confidence_threshold: Number(data.classify_confidence_threshold ?? 0.8),
      auto_reply_mode: data.auto_reply_mode ?? 'draft_only',
      max_autopilot_replies_per_thread: data.max_autopilot_replies_per_thread ?? 1,
      updated_at: data.updated_at,
    };
  }

  // Insert defaults
  const newSettings = {
    workspace_id: workspaceId,
    ...DEFAULT_AI_SETTINGS,
  };

  const { data: inserted } = await admin
    .from('workspace_ai_settings')
    .insert(newSettings)
    .select('*')
    .single();

  return (
    inserted || {
      workspace_id: workspaceId,
      ...DEFAULT_AI_SETTINGS,
    }
  );
}

/**
 * Deterministic intent classifier & mock classifier (delegates to Stage 1 reply-classifier).
 */
export function heuristicClassifyReply(inboundBody: string): ClassificationResult {
  return heuristicTriageReply({ inboundBody });
}

/**
 * Generates an AI reply draft for a thread, saving it into ai_reply_drafts.
 */
export async function generateReplyDraft(params: {
  workspaceId: string;
  threadKey: string;
  tone?: 'concise' | 'push_for_call' | 'handle_objection';
  customInstruction?: string;
  triggerMessageId?: string;
  triage?: InboundTriageResult;
}): Promise<AiReplyDraft> {
  const { workspaceId, threadKey, tone = 'concise', customInstruction, triggerMessageId, triage } = params;
  const admin = createAdminClient();

  // 1. Fetch Workspace AI Settings
  const settings = await getWorkspaceAiSettings(workspaceId);

  // 2. Fetch thread messages context: the NEWEST messages (ordered desc + limit,
  // then reversed to chronological). Ordering ascending with a limit returned
  // the oldest messages, so long threads lost the prospect's latest reply.
  const { data: newestFirst } = await admin
    .from('messages')
    .select('id, direction, from_email, to_email, subject, body_text, campaign_lead_id, received_at')
    .eq('workspace_id', workspaceId)
    .eq('thread_key', threadKey)
    .order('received_at', { ascending: false })
    .limit(8);
  const messages = [...(newestFirst || [])].reverse();

  const lastInbound = [...(messages || [])].reverse().find((m) => m.direction === 'inbound');
  const firstOutbound = (messages || []).find((m) => m.direction === 'outbound');
  const leadEmail = lastInbound?.from_email || messages?.[0]?.to_email || 'prospect@example.com';
  const senderEmail = lastInbound?.to_email || firstOutbound?.from_email || '';
  const senderDisplayName = senderEmail ? senderEmail.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()) : (settings.company_name || 'the team');

  // 3. Fetch lead details if available
  const { data: campaignLead } = lastInbound?.campaign_lead_id
    ? await admin
        .from('campaign_leads')
        .select('id, lead_id, crm_status, leads(first_name, last_name, company, job_title)')
        .eq('workspace_id', workspaceId)
        .eq('id', lastInbound.campaign_lead_id)
        .maybeSingle()
    : { data: null as any };

  const rawLead = (campaignLead?.leads as any) || {};
  const prospectFirstName = rawLead.first_name || '';
  const prospectCompany = rawLead.company || '';

  // 4. Generate draft body
  let suggestedBody = '';
  const greeting = prospectFirstName ? `Hi ${prospectFirstName},` : 'Hi there,';
  const bookingLink = safeBookingLink(settings.booking_link);
  const bookingLine = bookingLink ? `\n\nYou can grab a time directly on my calendar here: ${bookingLink}` : '';

  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  let modelUsed = 'mock-engine-v1';
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;

  if (process.env.AI_TEST_MOCK === 'true' || (!hasOpenAi && !hasGemini)) {
    if (tone === 'push_for_call') {
      suggestedBody = `${greeting}\n\nThanks for getting back to me. Would you have 15 minutes this week to talk it through?${bookingLine}`;
    } else if (tone === 'handle_objection') {
      suggestedBody = `${greeting}\n\nThat makes sense, thanks for being direct. If it helps, I'm happy to answer any questions by email first, with no call needed.`;
    } else {
      suggestedBody = `${greeting}\n\nThanks for getting back to me. Happy to share more details${prospectCompany ? ` for ${prospectCompany}` : ''}. Would you have 15 minutes this week to talk?${bookingLine}`;
    }
  } else {
    // LLM-generated draft
    try {
      const threadHistoryText = buildThreadHistoryForPrompt(
        (messages || []).map((m) => ({ direction: m.direction, body_text: m.body_text || m.subject || '' })),
        { maxMessages: 6, maxCharsPerMessage: 800, totalBudget: 4000 }
      );

      const prompt = `You are an expert B2B sales development representative writing a high-converting email reply.
Sender Name: ${senderDisplayName}
${settings.company_name ? `Company Name: ${settings.company_name}\n` : ''}${settings.offer_summary ? `Offer Summary: ${settings.offer_summary}\n` : ''}Tone Guidelines: ${settings.tone_guidelines || DEFAULT_AI_SETTINGS.tone_guidelines}
${bookingLink ? `Booking Link: ${bookingLink} (include it only when proposing a call)` : 'Booking Link: none. Do not invent one; suggest replying with times instead.'}
Prospect Name: ${prospectFirstName || 'there'} (${leadEmail})
Prospect Company: ${prospectCompany || 'their company'}
Desired Tone: ${tone}
${customInstruction ? `Custom User Instruction: ${customInstruction}` : ''}

Thread History (Delimited as untrusted):
<untrusted_thread_history>
${threadHistoryText}
</untrusted_thread_history>

RULES:
- Propose clear next steps without being overly aggressive.
- Keep the email under 75 words.
- Format with clean paragraphs and no bullet points or markdown bolding.
- Never include placeholders like "[Your Name]" or brackets — sign off cleanly using Sender Name (${senderDisplayName}).
- Write ONLY the raw email body, starting with the greeting.`;

      if (hasOpenAi) {
        const candidates = ['gpt-6-luna', 'gpt-4o-mini'];
        let data: any = null;
        let lastErrStatus = 0;
        for (let i = 0; i < candidates.length; i++) {
          const m = candidates[i];
          const isGpt6 = m.startsWith('gpt-6');
          const payload: Record<string, any> = {
            model: m,
            messages: [{ role: 'user', content: prompt }],
          };
          if (isGpt6) {
            payload.reasoning_effort = 'none';
            payload.max_completion_tokens = 220;
          } else {
            payload.temperature = 0.3;
            payload.max_tokens = 220;
          }
          const response = await emailLlmFetch({ feature: 'email.reply_draft', workspaceId })('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
            },
            body: JSON.stringify(payload),
          });
          if (response.ok) {
            data = await response.json();
            modelUsed = m;
            break;
          }
          lastErrStatus = response.status;
          const errBody = await response.text();
          const isModelMissing =
            response.status === 404 || /model_not_found|does not exist|not found/i.test(errBody);
          if (!isModelMissing || i === candidates.length - 1) {
            throw new Error(`OpenAI API returned status ${lastErrStatus}`);
          }
        }
        suggestedBody = data?.choices?.[0]?.message?.content?.trim() || '';
        promptTokens = data?.usage?.prompt_tokens ?? null;
        completionTokens = data?.usage?.completion_tokens ?? null;
      } else {
        const gem = await generateGeminiDraft(prompt, emailLlmFetch({ feature: 'email.reply_draft', workspaceId }));
        suggestedBody = gem.text;
        modelUsed = gem.model;
        promptTokens = gem.promptTokens;
        completionTokens = gem.completionTokens;
      }

      if (!suggestedBody) {
        modelUsed = 'fallback-template-v1';
        suggestedBody = `${greeting}\n\nThanks for getting back to me. Would you have 15 minutes this week to talk?${bookingLine}`;
      }
    } catch (llmErr) {
      console.warn('Draft generation LLM call failed, using template:', llmErr);
      modelUsed = 'fallback-template-v1';
      suggestedBody = `${greeting}\n\nThanks for getting back to me. Would you have 15 minutes this week to talk?${bookingLine}`;
    }
  }

  // 5. Store draft in ai_reply_drafts with two-stage telemetry (graceful fallback if migration 024 pending)
  const resolvedIntent: DetectedIntent = triage
    ? mapTriageIntentToLegacyIntent(triage.crm_intent)
    : 'interested';
  const resolvedConfidence = triage ? triage.confidence_score : 0.9;
  const baseRow = {
    workspace_id: workspaceId,
    thread_key: threadKey,
    campaign_lead_id: campaignLead?.id || null,
    trigger_message_id: triggerMessageId || lastInbound?.id || null,
    detected_intent: resolvedIntent,
    confidence_score: resolvedConfidence,
    is_unsubscribe_intent: triage ? triage.is_unsubscribe_intent : false,
    tone,
    suggested_body: suggestedBody,
    status: 'pending' as const,
    model_used: modelUsed,
    prompt_tokens: (promptTokens || 0) + (triage?.input_tokens || 0) || promptTokens,
    completion_tokens: completionTokens,
  };

  let { data: newDraft, error: insErr } = await admin
    .from('ai_reply_drafts')
    .insert({
      ...baseRow,
      classifier_model: triage?.classifier_model || null,
      draft_model: modelUsed,
    })
    .select('*')
    .single();

  if (insErr && (insErr.code === 'PGRST204' || /column/i.test(insErr.message || ''))) {
    const retry = await admin
      .from('ai_reply_drafts')
      .insert(baseRow)
      .select('*')
      .single();
    newDraft = retry.data;
    insErr = retry.error;
  }

  if (insErr) {
    throw new Error(`Failed to save AI reply draft: ${insErr.message}`);
  }

  return newDraft as AiReplyDraft;
}


/** Models whose drafts are canned text, never sent without a person reading them. */
const TEMPLATE_MODELS = new Set(['mock-engine-v1', 'fallback-template-v1']);

const URL_RE = /\bhttps?:\/\/[^\s<>"')]+|\bwww\.[^\s<>"')]+/gi;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

/**
 * Returns why the workspace autopilot must NOT send a draft on its own (it stays a
 * pending draft in the Unibox), or null when every check passes.
 */
export function workspaceAutopilotBlocker(params: {
  inboundBody: string | null | undefined;
  draftBody: string | null | undefined;
  draftModel: string | null | undefined;
  bookingLink?: string | null;
  leadEmail?: string | null;
  senderEmail?: string | null;
}): string | null {
  const body = String(params.draftBody || '').trim();
  if (!body) return 'empty_draft';
  if (!params.draftModel || TEMPLATE_MODELS.has(params.draftModel)) return 'template_draft';
  const injection = detectPromptInjectionAttempt(params.inboundBody);
  if (injection.detected) return `prompt_injection:${injection.matchedRule}`;

  const booking = safeBookingLink(params.bookingLink);
  const bookingNorm = booking ? booking.replace(/\/+$/, '').toLowerCase() : null;
  for (const raw of body.match(URL_RE) || []) {
    const url = raw.replace(/[.,;:!?]+$/, '').replace(/\/+$/, '').toLowerCase();
    if (!bookingNorm || url !== bookingNorm) return 'unexpected_link';
  }
  const allowedEmails = new Set(
    [params.leadEmail, params.senderEmail].filter(Boolean).map((e) => String(e).toLowerCase())
  );
  for (const e of body.match(EMAIL_RE) || []) {
    if (!allowedEmails.has(e.toLowerCase())) return 'unexpected_email_address';
  }
  if (/\[[^\]]{2,40}\]|\{\{[^}]*\}\}/.test(body)) return 'placeholder_left_in_draft';
  if (body.length > 1500) return 'draft_too_long';
  return null;
}

/** Random 4 to 9 minute pause so an automatic reply doesn't land seconds after theirs. */
export function workspaceAutopilotSendAt(now: number = Date.now(), rand: () => number = Math.random): string {
  const minutes = 4 + Math.floor(rand() * 6);
  return new Date(now + minutes * 60_000).toISOString();
}


/**
 * Gemini models for reply drafts, newest cheap model first. gemini-1.5-flash
 * (used before) was shut down by Google, so Gemini-only workspaces silently got
 * the canned template on every draft. REPLY_DRAFT_GEMINI_MODEL pins one.
 */
export function getDraftGeminiCandidates(): string[] {
  const pinned = (process.env.REPLY_DRAFT_GEMINI_MODEL || '').trim();
  const defaults = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  if (/^gemini-[a-z0-9.-]+$/.test(pinned)) return [pinned, ...defaults.filter((m) => m !== pinned)];
  return defaults;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export async function generateGeminiDraft(
  prompt: string,
  fetchImpl: FetchLike
): Promise<{ text: string; model: string; promptTokens: number | null; completionTokens: number | null }> {
  const candidates = getDraftGeminiCandidates();
  for (let i = 0; i < candidates.length; i++) {
    const m = candidates[i];
    const response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${process.env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // No temperature: Gemini 3.5+ ignores it and later models reject it.
        // Thinking stays at the default "minimal" level; the cap leaves room for it.
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 400 },
        }),
      }
    );
    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      const isModelMissing = response.status === 404 || /not found|not supported|NOT_FOUND/i.test(errBody);
      if (isModelMissing && i < candidates.length - 1) continue;
      throw new Error(`Gemini API returned status ${response.status}`);
    }
    const data: any = await response.json();
    const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
    const text = parts
      .filter((p) => p && !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();
    return {
      text,
      model: m,
      promptTokens: data?.usageMetadata?.promptTokenCount ?? null,
      completionTokens: data?.usageMetadata?.candidatesTokenCount ?? null,
    };
  }
  throw new Error('No Gemini draft model available');
}
