/**
 * How email autopilot keeps a real person from being left without an answer: who it answers, and the
 * short "our team has it" email that goes while a message waits for a person. Saved per workspace in
 * workspace_settings ("email.ai_replies"), through the AI settings route (owners and admins).
 */
import { createAdminClient } from './supabase/admin';
import { sendUniboxReply, type SendUniboxReplyParams } from './supabase-unibox';
import { holdingText } from '@/lib/agents/reply-policy';
import { signOffBlock } from '@/lib/agents/reply-layout';
import { EMAIL_REPLY_POLICY_KEY, type AutopilotAnswers } from './ai-settings-defaults';

export type EmailReplyPolicy = { answer: AutopilotAnswers; holdingMessage: string };

/** What marks a holding email among the drafts: it is not one of the AI's replies, so it counts toward no limit. */
export const HOLDING_MODEL = 'holding_reply';

export async function getEmailReplyPolicy(workspaceId: string): Promise<EmailReplyPolicy> {
  const { data, error } = await createAdminClient()
    .from('workspace_settings')
    .select('value')
    .eq('workspace_id', workspaceId)
    .eq('key', EMAIL_REPLY_POLICY_KEY)
    .maybeSingle();
  // not knowing what was chosen is no reason to send more than before
  if (error) return { answer: 'careful', holdingMessage: '' };
  const value = ((data as { value?: Record<string, unknown> } | null)?.value || {}) as Record<string, unknown>;
  return { answer: value.answer === 'careful' ? 'careful' : 'everyone', holdingMessage: holdingText(value.holdingMessage) };
}

export async function saveEmailReplyPolicy(workspaceId: string, patch: Partial<EmailReplyPolicy>, userId?: string | null) {
  const next = { ...(await getEmailReplyPolicy(workspaceId)), ...patch };
  const { error } = await createAdminClient()
    .from('workspace_settings')
    .upsert(
      { workspace_id: workspaceId, key: EMAIL_REPLY_POLICY_KEY, value: next, updated_by: userId ?? null, updated_at: new Date().toISOString() },
      { onConflict: 'workspace_id,key' }
    );
  if (error) throw error;
}

export const holdingBody = (greeting: string, message: string, signOff: string) => `${greeting}\n\n${message}\n\n${signOffBlock(signOff, /^(?:hi|hello|hey|dear)\b/i.test(greeting))}`;

let send: (params: SendUniboxReplyParams) => Promise<unknown> = sendUniboxReply;
export function __setHoldingSenderForTests(fn: typeof send | null) {
  send = fn || sendUniboxReply;
}

/**
 * Tells them their email is with the team, in the same conversation. Once a day per conversation, so two
 * machines can't keep answering each other. The message stays unread, for the team to answer.
 */
export async function sendHoldingReply(params: {
  workspaceId: string;
  threadKey: string;
  campaignLeadId: string | null;
  agentId?: string | null;
  greeting: string;
  signOff: string;
  message: string;
  /** the newest message when this was decided: nothing goes if anything landed since */
  expectedLastMessageId?: string | null;
  intent: string;
  confidence: number;
}): Promise<boolean> {
  if (!params.message) return false;
  const admin = createAdminClient();
  const dayAgo = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { count, error } = await admin
    .from('ai_reply_drafts')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', params.workspaceId)
    .eq('thread_key', params.threadKey)
    .eq('model_used', HOLDING_MODEL)
    .in('status', ['approved', 'auto_sent'])
    .gte('created_at', dayAgo);
  if (error || (count || 0) > 0) return false;

  const body = holdingBody(params.greeting, params.message, params.signOff);
  const row = {
    workspace_id: params.workspaceId,
    thread_key: params.threadKey,
    campaign_lead_id: params.campaignLeadId,
    detected_intent: params.intent,
    confidence_score: Number(params.confidence.toFixed(4)),
    is_unsubscribe_intent: false,
    tone: 'concise',
    suggested_body: body,
    status: 'approved',
    agent_id: params.agentId ?? null,
    model_used: HOLDING_MODEL,
  };
  // written down before it goes, so a second run sees it
  let saved = await admin.from('ai_reply_drafts').insert(row).select('id').single();
  if (saved.error) {
    const { agent_id: _agent, ...older } = row;
    saved = await admin.from('ai_reply_drafts').insert(older).select('id').single();
  }
  const id = (saved.data as { id?: string } | null)?.id;
  if (!id) return false;

  try {
    await send({ workspaceId: params.workspaceId, threadKey: params.threadKey, bodyText: body, expectedLastMessageId: params.expectedLastMessageId, keepUnread: true });
  } catch (e) {
    console.warn('[reply-policy] holding email not sent:', (e as Error)?.message);
    await admin.from('ai_reply_drafts').update({ status: 'discarded' }).eq('id', id);
    return false;
  }
  await admin.from('ai_reply_drafts').update({ status: 'auto_sent' }).eq('id', id);
  return true;
}
