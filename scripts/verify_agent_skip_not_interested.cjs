/**
 * The reply agent's "Do not reply to Not Interested" switch changes what happens, and removal
 * requests are honoured either way. Run: npm test -- skip_not_interested
 */
require('tsx/cjs');
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'test-key-not-real';
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/supabase-unibox.ts', {
  sendUniboxReply: async () => ({ success: true }),
  ThreadConflictError: class extends Error {},
  ThreadNotFoundError: class extends Error {},
});
let drafts = 0;
mock('lib/email/ai-budget.ts', {
  emailLlmFetch: () => async () => {
    drafts++;
    return {
      ok: true, status: 200, text: async () => '',
      json: async () => ({
        usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
        choices: [{ message: { content: JSON.stringify({ reply_body: 'Hi Sam,\n\nNo problem at all.\n\nAlex', needs_human_handoff: false }) } }],
      }),
    };
  },
});
const { executeReplyAgentForInbound } = require(path.join(root, 'lib/email/reply-agent-engine.ts'));

const W = 'aaaaaaaa-1111-4111-8111-111111111111';
const now = () => new Date().toISOString();
const agent = (skip) => ({
  id: 'agent-1', workspace_id: W, name: 'Reply Agent', agent_type: 'reply_agent', status: 'active', mode: 'review',
  campaign_scope: 'all', campaign_ids: [], skip_ooo: true, skip_auto_replies: true, skip_not_interested: skip,
  max_auto_replies_per_lead: 5, reply_delay_minutes: 0, escalation_email: null, escalation_triggers: [], max_reply_age_hours: 24,
  signature: 'Alex', low_info_replies: 'review', audience: 'lead_base', reply_only_in_our_threads: false, excluded_domains: [],
  skip_crm_statuses: [], daily_ai_run_cap: 200,
});
const WORDS = 'Thanks, but we are not interested at the moment.';
const triage = (over = {}) => ({
  crm_intent: 'not_interested', confidence: 0.95, probabilities: {}, is_auto_reply_prob: 0, needs_escalation_prob: 0, urgency_score: 0.2,
  classifier_model: 'heuristic', input_tokens: 0, detected_intent: 'not_interested', confidence_score: 0.95, is_unsubscribe_intent: false, reasoning: 't', ...over,
});
function seed(a) {
  db = createFakeSupabase({
    contact_holds: [], messages: [{ id: 'm1', workspace_id: W, thread_key: 'k', direction: 'inbound', from_email: 'sam@prospect.com', body_text: WORDS, received_at: now(), created_at: now() }],
    workspace_agents: [a], ai_agent_runs: [], ai_reply_drafts: [], agent_knowledge_files: [], workspaces: [{ id: W, name: 'Acme' }],
    leads: [{ id: 'l1', workspace_id: W, email: 'sam@prospect.com' }], campaigns: [{ id: 'c1', workspace_id: W }],
    campaign_leads: [{ id: 'cl1', workspace_id: W, campaign_id: 'c1', lead_id: 'l1', status: 'contacted', crm_status: 'lead' }],
    global_blocklist: [], workspace_settings: [], email_accounts: [],
  });
  drafts = 0;
}
const run = (a, over = {}) => executeReplyAgentForInbound({
  workspaceId: W, campaignId: 'c1', campaignLeadId: 'cl1', leadId: 'l1', prospectEmail: 'sam@prospect.com', prospectName: 'Sam',
  threadKey: 'k', messageKey: 'm1', subject: 'Re: hello', inboundBody: WORDS, triage: triage(), overrideAgent: a,
  inboundReceivedAt: now(), threadHasWorkspaceOutbound: true, ...over,
});
const lead = () => db.tables.campaign_leads[0];

(async () => {
  for (const priorCrmStatus of ['lead', 'not_interested']) {
    let a = agent(true);
    seed(a);
    let r = await run(a, { priorCrmStatus });
    assert.strictEqual(r.outcome, 'skipped_negative');
    assert.strictEqual(drafts, 0);
    console.log(`ok switch on: a "no" is left alone (status before: ${priorCrmStatus})`);

    a = agent(false);
    seed(a);
    r = await run(a, { priorCrmStatus });
    assert.notStrictEqual(r.outcome, 'skipped_negative', JSON.stringify(r));
    assert.ok(drafts > 0, 'a reply was written');
    assert.strictEqual(lead().crm_status, 'not_interested', 'the lead is still marked');
    console.log(`ok switch off: a "no" gets a reply for review (status before: ${priorCrmStatus})`);
  }

  let a = agent(false);
  seed(a);
  await run(a, { triage: triage({ crm_intent: 'unsubscribe', detected_intent: 'unsubscribe', is_unsubscribe_intent: true }), inboundBody: 'Please remove me from your list.' });
  assert.strictEqual(drafts, 0);
  console.log('ok switch off: a removal request is still never answered');
  seed(a);
  await run(a, { campaignLeadStatus: 'unsubscribed' });
  assert.strictEqual(drafts, 0);
  console.log('ok switch off: someone already unsubscribed is left alone');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1); });
