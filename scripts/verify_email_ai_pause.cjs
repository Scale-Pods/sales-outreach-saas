/**
 * "Pause AI" for one person in email: nothing is written or sent for them, their opt-out still counts,
 * campaign follow-ups wait, and turning it back on restores both.
 * Run: npm test -- email_ai_pause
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
const sent = [];
mock('lib/email/supabase-unibox.ts', {
  sendUniboxReply: async (p) => { sent.push(p); return { success: true }; },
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
        choices: [{ message: { content: JSON.stringify({ reply_body: 'Hi Sam,\n\nHappy to help.\n\nAlex', needs_human_handoff: false }) } }],
      }),
    };
  },
});
mock('lib/email/supabase-ai-copilot.ts', {
  getWorkspaceAiSettings: async () => ({}),
  classifyInboundReply: async () => ({}),
  generateReplyDraft: async () => { drafts++; return { id: 'd', suggested_body: 'Hi', model_used: 'm' }; },
  workspaceAutopilotBlocker: () => null,
  workspaceAutopilotSendAt: () => new Date().toISOString(),
});

const { emailPause, pauseEmailContact, resumeEmailContact } = require(path.join(root, 'lib/email/contact-pause.ts'));
const { executeReplyAgentForInbound, dispatchDueScheduledAutopilotReplies } = require(path.join(root, 'lib/email/reply-agent-engine.ts'));
const { answerByAutopilot } = require(path.join(root, 'lib/email/supabase-reply-sync.ts'));
const { mayContact } = require(path.join(root, 'lib/outreach/contact.ts'));
const { clientStore } = require(path.join(root, 'lib/outreach/store.ts'));

const W = 'aaaaaaaa-1111-4111-8111-111111111111';
const agent = {
  id: 'agent-1', workspace_id: W, name: 'Reply Agent', agent_type: 'reply_agent', status: 'active', mode: 'autopilot',
  campaign_scope: 'all', campaign_ids: [], skip_ooo: true, skip_auto_replies: true, skip_not_interested: true,
  max_auto_replies_per_lead: 5, reply_delay_minutes: 0, escalation_email: null, escalation_triggers: [], max_reply_age_hours: 24,
  signature: 'Alex', low_info_replies: 'review', audience: 'lead_base', reply_only_in_our_threads: false, excluded_domains: [],
  skip_crm_statuses: [], daily_ai_run_cap: 200,
};
const now = () => new Date().toISOString();
const triage = (over = {}) => ({
  crm_intent: 'question', confidence: 0.95, probabilities: {}, is_auto_reply_prob: 0, needs_escalation_prob: 0, urgency_score: 0.2,
  classifier_model: 'heuristic', input_tokens: 0, detected_intent: 'question', confidence_score: 0.95, is_unsubscribe_intent: false, reasoning: 't', ...over,
});
function seed(extra = {}) {
  db = createFakeSupabase({
    contact_holds: [], messages: [{ id: 'm1', workspace_id: W, thread_key: 'k', direction: 'inbound', from_email: 'sam@prospect.com', body_text: 'What does it cost?', received_at: now(), created_at: now() }],
    workspace_agents: [agent], ai_agent_runs: [], ai_reply_drafts: [], agent_knowledge_files: [], workspaces: [{ id: W, name: 'Acme' }],
    leads: [{ id: 'l1', workspace_id: W, email: 'Sam@Prospect.com' }], campaigns: [{ id: 'c1', workspace_id: W }],
    campaign_leads: [{ id: 'cl1', workspace_id: W, campaign_id: 'c1', lead_id: 'l1', status: 'contacted' }],
    global_blocklist: [], workspace_settings: [], email_accounts: [], ...extra,
  });
  sent.length = 0; drafts = 0;
}
const run = (over = {}) => executeReplyAgentForInbound({
  workspaceId: W, campaignId: null, campaignLeadId: null, leadId: 'l1', prospectEmail: 'sam@prospect.com', prospectName: 'Sam',
  threadKey: 'k', messageKey: 'm1', subject: 'Re: hello', inboundBody: 'What does it cost?', triage: triage(), overrideAgent: agent,
  inboundReceivedAt: now(), threadHasWorkspaceOutbound: true, leadBaseRecord: { id: 'l1', email: 'sam@prospect.com' }, ...over,
});
const pause = (days = 7) => pauseEmailContact(db, { workspaceId: W, email: ' Sam@Prospect.com ', days, userEmail: 'me@acme.com' });
const canSend = () => mayContact(clientStore(db), { workspaceId: W, channel: 'email', leadId: 'l1', email: 'sam@prospect.com', stopOnReply: false });

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('pause, read back, and another person or workspace is not affected', async () => {
    seed();
    assert.strictEqual(await emailPause(db, W, 'sam@prospect.com'), null);
    await pause(7);
    const p = await emailPause(db, W, 'SAM@prospect.com');
    assert.strictEqual(p.by, 'me@acme.com');
    assert.ok(Date.parse(p.until) > Date.now() + 6 * 86_400_000);
    assert.strictEqual(await emailPause(db, W, 'kim@prospect.com'), null);
    assert.strictEqual(await emailPause(db, 'other-workspace', 'sam@prospect.com'), null);
    assert.strictEqual(await emailPause(db, W, 'sam@prospect.com', Date.now() + 8 * 86_400_000), null, 'ends by itself');
  });
  await t('the reply agent writes and sends nothing for a paused person, and no holding email', async () => {
    seed({ workspace_settings: [{ workspace_id: W, key: 'email.reply_policy', value: { answer: 'everyone', holdingMessage: 'Got it, we will reply.' } }] });
    await pause(null);
    const res = await run();
    assert.strictEqual(res.handled, true, 'so the workspace assistant does not take over');
    assert.strictEqual(res.outcome, 'skipped_negative');
    assert.deepStrictEqual([drafts, sent.length, db.tables.ai_reply_drafts.length], [0, 0, 0]);
    assert.match(db.tables.ai_agent_runs[0].summary, /AI paused/);
  });
  await t('without a pause the same message is answered', async () => {
    seed();
    assert.strictEqual((await run()).outcome, 'auto_replied');
    assert.strictEqual(sent.length, 1);
  });
  await t('an opt-out from a paused person still counts', async () => {
    seed();
    await pause(null);
    await run({ campaignId: 'c1', campaignLeadId: 'cl1', inboundBody: 'unsubscribe', triage: triage({ crm_intent: 'unsubscribe', detected_intent: 'unsubscribe', is_unsubscribe_intent: true }) });
    assert.strictEqual(db.tables.campaign_leads[0].status, 'unsubscribed');
    assert.strictEqual(sent.length, 0);
  });
  await t('a reply already queued when they are paused stays as a draft', async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    seed({ ai_reply_drafts: [{ id: 'd1', workspace_id: W, thread_key: 'k', campaign_lead_id: null, suggested_body: 'Hi', created_at: now(), agent_id: agent.id, status: 'scheduled', scheduled_send_at: past }] });
    await pause(7);
    await dispatchDueScheduledAutopilotReplies();
    assert.strictEqual(db.tables.ai_reply_drafts[0].status, 'pending');
    assert.strictEqual(sent.length, 0);
  });
  await t('the workspace assistant writes nothing for a paused person', async () => {
    seed();
    await pause(7);
    await answerByAutopilot({ admin: db, account: { workspace_id: W, email: 'me@acme.com' }, threadKey: 'k', triggerMessageId: 'm1', matchedLead: { leads: {} }, fromEmail: 'sam@prospect.com', replyText: 'Hi', classification: triage(), settings: { max_autopilot_replies_per_thread: 3 } });
    assert.strictEqual(drafts, 0);
  });
  await t('campaign messages wait while paused and are due again when turned back on', async () => {
    seed();
    await pause(30);
    const held = await canSend();
    assert.deepStrictEqual([held.ok, held.reason], [false, 'hold']);
    Object.assign(db.tables.campaign_leads[0], { status: 'pending', last_error: held.message, next_send_at: held.until });
    await resumeEmailContact(db, W, 'sam@prospect.com');
    assert.strictEqual(await emailPause(db, W, 'sam@prospect.com'), null);
    assert.ok(Date.parse(db.tables.campaign_leads[0].next_send_at) <= Date.now());
    assert.strictEqual((await canSend()).ok, true);
  });
  console.log(`${ok}/7`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
