/**
 * "Test your agent": what this Reply Agent would do with a customer's message. It runs the real engine
 * with dryRun, so the rules, knowledge, model and prompt are the live ones. Nothing is sent, saved,
 * suppressed or alerted. It costs credits like a real reply.
 */
import { z } from 'zod';
import { createAdminClient } from './supabase/admin';
import { classifyUniboxMessage } from './decision-engine';
import { agentTriageFrom } from './triage-map';
import { executeReplyAgentForInbound, type ReplyAgentExecutionResult, type ReplyAgentRecord } from './reply-agent-engine';
import { detectOooText, detectRfcAutoReply } from './reply-suppression';

const short = z.string().max(500).nullable();
const long = z.string().max(6000).nullable();

/** The settings as they are on screen, saved or not. */
export const AgentTestSettings = z
  .object({
    mode: z.enum(['review', 'autopilot']),
    tone_preset: short,
    reply_length: short,
    tone_instructions: long,
    custom_constraints: long,
    clarification_guidance: long,
    handover_guidance: long,
    calendar_link: short,
    signature: short,
    low_info_replies: z.enum(['review', 'skip']).nullable(),
    skip_ooo: z.boolean(),
    skip_auto_replies: z.boolean(),
    skip_not_interested: z.boolean(),
    max_auto_replies_per_lead: z.number().int().min(1).max(20),
    reply_delay_minutes: z.number().int().min(0).max(120),
    max_reply_age_hours: z.number().min(1).max(720).nullable(),
    business_days_only: z.boolean().nullable(),
    business_timezone: short,
    escalation_email: short,
    escalation_triggers: z.array(z.string().max(60)).max(20),
    excluded_domains: z.array(z.string().max(200)).max(200),
  })
  .partial();

export const AgentTestInput = z.object({
  messages: z.array(z.object({ from: z.enum(['customer', 'agent']), text: z.string().trim().min(1).max(4000) })).min(1).max(12),
  subject: z.string().max(300).optional(),
  lead_id: z.string().uuid().nullable().optional(),
  settings: AgentTestSettings.optional(),
});
export type AgentTestInput = z.infer<typeof AgentTestInput>;

export type AgentTestResult = {
  /** send: goes by itself · later: by itself after a wait · review: waits for a person · none: nothing is written · stop: they're opted out */
  outcome: 'send' | 'later' | 'review' | 'none' | 'stop';
  /** in plain words */
  note: string;
  reply: string | null;
  intent: string | null;
  sources: string[];
  alerts: boolean;
  /** the "our team has it" email they would get while this waits */
  holding: string | null;
  /** what keeps real replies from using this agent right now */
  warnings: string[];
};

const HELD: Record<NonNullable<ReplyAgentExecutionResult['heldBecause']>, string> = {
  person_needed: 'The AI says a person should answer this, so the reply waits for you.',
  unreadable_answer: 'The AI’s answer came back badly formed, so it waits for you.',
  low_confidence: 'The AI is less than 80% sure what they mean, so the reply waits for you.',
  too_old: 'The message is older than this agent answers by itself, so the reply waits for you.',
  review_mode: 'Review mode: the reply waits for you to check and send it.',
  send_failed: 'The reply waits for you.',
  other_workspace: 'This inbox is also connected in another workspace, which answers it.',
  closing_message: 'This only closes the conversation, so nothing is sent by itself. A short draft is left in case you want to add something.',
};

export async function runAgentTest(workspaceId: string, saved: ReplyAgentRecord & { status?: string }, input: AgentTestInput): Promise<AgentTestResult> {
  const agent = { ...saved, ...(input.settings || {}) } as ReplyAgentRecord & { excluded_domains?: string[] | null };
  const last = input.messages[input.messages.length - 1];
  if (last.from !== 'customer') throw new Error('Write a message as the customer first.');

  const admin = createAdminClient();
  // read, not getWorkspaceAiSettings(): that writes a default row when there is none
  const [{ data: lead }, { data: account }, { data: aiSettings }] = await Promise.all([
    input.lead_id
      ? admin.from('leads').select('id, email, first_name, last_name, company').eq('id', input.lead_id).eq('workspace_id', workspaceId).maybeSingle()
      : Promise.resolve({ data: null }),
    admin.from('email_accounts').select('id').eq('workspace_id', workspaceId).order('created_at', { ascending: true }).limit(1).maybeSingle(),
    admin.from('workspace_ai_settings').select('auto_classify_enabled').eq('workspace_id', workspaceId).maybeSingle(),
  ]);
  if (input.lead_id && !lead) throw new Error('That lead isn’t in this workspace any more.');

  const warnings: string[] = [];
  if (saved.status !== 'active') warnings.push('This agent isn’t active, so real replies don’t use it yet.');
  if ((aiSettings as any)?.auto_classify_enabled === false) warnings.push('Automatic reply sorting is off for this workspace, so no agent runs on real replies.');

  const subject = input.subject?.trim() || 'Re: our conversation';
  const email = String((lead as any)?.email || 'customer@example.com').toLowerCase();
  const done = (outcome: AgentTestResult['outcome'], note: string, extra: Partial<AgentTestResult> = {}): AgentTestResult => ({
    outcome,
    note,
    reply: null,
    intent: null,
    sources: [],
    alerts: false,
    holding: null,
    warnings,
    ...extra,
  });

  // the same checks reply sync makes before any agent sees a message
  if (detectRfcAutoReply({ fromEmail: email, subject, body: last.text }) || detectOooText({ subject, body: last.text })) {
    return done('none', 'This reads like an out of office or automatic reply, so nothing is written.');
  }

  const sorted = await classifyUniboxMessage({ workspaceId, fromEmail: email, prospectEmail: email, subject, body: last.text });
  const triage = agentTriageFrom(sorted);

  const before = input.messages.slice(0, -1);
  const result = await executeReplyAgentForInbound({
    workspaceId,
    campaignId: null,
    campaignLeadId: 'test',
    leadId: (lead as any)?.id || '',
    prospectEmail: email,
    prospectName: lead ? [(lead as any).first_name, (lead as any).last_name].filter(Boolean).join(' ') || null : null,
    companyName: (lead as any)?.company || null,
    threadKey: 'test',
    messageKey: '',
    preferredAccountId: (account as any)?.id || null,
    subject,
    inboundBody: last.text,
    lastOutboundTouch: [...before].reverse().find((m) => m.from === 'agent')?.text ?? null,
    triage,
    overrideAgent: agent,
    inboundReceivedAt: new Date().toISOString(),
    threadHasWorkspaceOutbound: true,
    dryRun: true,
    testThread: input.messages.map((m) => ({ direction: m.from === 'customer' ? ('inbound' as const) : ('outbound' as const), body_text: m.text })),
  });

  const extra = {
    reply: result.draftBody ?? null,
    intent: triage.crm_intent,
    sources: result.sources ?? [],
    alerts: Boolean(result.wouldAlert),
    holding: result.holding ?? null,
  };
  if (result.blockedReason === 'outside_audience:domain_excluded') return done('none', 'This sender’s domain is on the agent’s excluded list, so it stays quiet.', extra);
  if (result.blockedReason) return done('none', 'This agent’s audience settings leave this message out.', extra);
  if (result.outcome === 'skipped_daily_cap') return done('none', 'This agent has reached its limit of runs for today.', extra);
  if (result.outcome === 'skipped_ooo' || result.outcome === 'skipped_auto_reply') return done('none', 'This reads like an automatic reply, so nothing is written.', extra);
  if (result.outcome === 'skipped_cap') return done('none', `The agent has already answered ${agent.max_auto_replies_per_lead} times, your limit, so a person takes over.`, extra);
  if (result.outcome === 'error') return done('none', 'The AI could not write a reply. On a real message it would show as needing you. Check your credits and try again.', extra);
  if (triage.is_unsubscribe_intent || triage.crm_intent === 'unsubscribe') {
    // held back when the AI isn't sure or there are no clear words, exactly as for a real reply
    return result.needsReview
      ? done('none', 'This may be asking to stop. Nothing is written, and it waits for you to decide.', extra)
      : done('stop', 'They asked to stop: they are removed from your campaigns and nothing is written.', extra);
  }
  if (result.outcome === 'skipped_negative') return done('none', result.needsReview ? 'Nothing is written: this message is left for you.' : 'They aren’t interested or aren’t the right person, so nothing is written.', extra);
  if (result.delivery === 'send') return done('send', 'The agent would send this by itself.', extra);
  if (result.delivery === 'later') {
    const minutes = Math.max(1, Math.round((Date.parse(result.sendAt || '') - Date.now()) / 60_000));
    return done('later', minutes > 180 ? 'The agent would send this on your next business day.' : `The agent would send this by itself after ${minutes} minute${minutes === 1 ? '' : 's'}.`, extra);
  }
  return done('review', result.heldBecause ? HELD[result.heldBecause] : 'This reply would wait for you to check and send it.', extra);
}
