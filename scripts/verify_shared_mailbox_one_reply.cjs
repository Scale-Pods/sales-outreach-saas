/**
 * One mailbox connected in two workspaces: an incoming email gets one automatic reply, not two.
 * Run: npm test -- shared_mailbox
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
mock('lib/email/ai-budget.ts', {
  emailLlmFetch: () => async () => ({
    ok: true, status: 200, text: async () => '',
    json: async () => ({
      usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
      choices: [{ message: { content: JSON.stringify({ reply_body: 'Hi Sam,\n\nHappy to help.\n\nAlex', needs_human_handoff: false, handoff_reason: '' }) } }],
    }),
  }),
});

// the workspace assistant's own draft writing is stood in for; its checks pass
mock('lib/email/supabase-ai-copilot.ts', {
  getWorkspaceAiSettings: async () => ({}),
  classifyInboundReply: async () => ({}),
  generateReplyDraft: async ({ workspaceId }) => {
    const { data } = await db.from('ai_reply_drafts').insert({ workspace_id: workspaceId, thread_key: 'k', status: 'pending', suggested_body: 'Hi', model_used: 'm' }).select('*').single();
    return data;
  },
  workspaceAutopilotBlocker: () => null,
  workspaceAutopilotSendAt: () => new Date(Date.now() + 60_000).toISOString(),
});

const { answerByAutopilot } = require(path.join(root, 'lib/email/supabase-reply-sync.ts'));
const { mayAnswerAutomatically } = require(path.join(root, 'lib/email/mailbox-claim.ts'));
const { executeReplyAgentForInbound } = require(path.join(root, 'lib/email/reply-agent-engine.ts'));
const { agentReplyNote } = require(path.join(root, 'lib/email/agent-reply-note.ts'));

const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = 'bbbbbbbb-2222-4222-8222-222222222222';
const agent = (ws) => ({
  id: `agent-${ws.slice(0, 4)}`, workspace_id: ws, name: 'Reply Agent', agent_type: 'reply_agent', status: 'active', mode: 'autopilot',
  campaign_scope: 'all', campaign_ids: [], skip_ooo: true, skip_auto_replies: true, skip_not_interested: true,
  max_auto_replies_per_lead: 5, reply_delay_minutes: 0, escalation_email: null, escalation_triggers: [], max_reply_age_hours: 24,
  signature: 'Alex', low_info_replies: 'review', audience: 'lead_base', reply_only_in_our_threads: false, excluded_domains: [],
  skip_crm_statuses: [], daily_ai_run_cap: 200,
});
const triage = {
  crm_intent: 'question', confidence: 0.95, probabilities: {}, is_auto_reply_prob: 0, needs_escalation_prob: 0, urgency_score: 0.2,
  classifier_model: 'heuristic', input_tokens: 0, detected_intent: 'question', confidence_score: 0.95, is_unsubscribe_intent: false, reasoning: 't',
};

const now = () => new Date().toISOString();
const inbound = (ws, account, extra = {}) => ({
  id: ws === A ? 'aaaaaaaa-0000-4000-8000-000000000001' : 'bbbbbbbb-0000-4000-8000-000000000001',
  workspace_id: ws, email_account_id: account, thread_key: 'k', direction: 'inbound', from_email: 'sam@prospect.com',
  to_email: 'me@acme.com', message_id: '<in-1@prospect.com>', in_reply_to: null, body_text: 'What does it cost?',
  received_at: now(), created_at: now(), ...extra,
});

function seed({ accounts, messages }) {
  const locks = [];
  db = createFakeSupabase(
    {
      email_accounts: accounts, messages, worker_locks: locks, workspace_agents: [agent(A), agent(B)], ai_agent_runs: [],
      ai_reply_drafts: [], agent_knowledge_files: [], workspaces: [{ id: A, name: 'Acme' }, { id: B, name: 'Test' }],
      leads: [{ id: 'l1', workspace_id: A, email: 'sam@prospect.com' }, { id: 'l2', workspace_id: B, email: 'sam@prospect.com' }],
      campaigns: [], campaign_leads: [], global_blocklist: [], workspace_settings: [],
    },
    {
      // same rule as the database function: insert the lock unless someone holds it
      try_acquire_worker_lock_owned: ({ p_lock_key, p_owner_token }, tables) => {
        if (tables.worker_locks.some((l) => l.lock_key === p_lock_key)) return { data: null, error: null };
        tables.worker_locks.push({ lock_key: p_lock_key, owner_token: p_owner_token });
        return { data: p_owner_token, error: null };
      },
    }
  );
  sent.length = 0;
}
const both = (statusB = 'connected') => [
  { id: 'acc-a', workspace_id: A, email: 'me@acme.com', is_active: true, status: 'connected' },
  { id: 'acc-b', workspace_id: B, email: 'Me@Acme.com', is_active: true, status: statusB },
];
const msgs = () => [inbound(A, 'acc-a'), inbound(B, 'acc-b')];
const answer = (ws) => executeReplyAgentForInbound({
  workspaceId: ws, campaignId: null, campaignLeadId: null, leadId: ws === A ? 'l1' : 'l2', prospectEmail: 'sam@prospect.com',
  prospectName: 'Sam', threadKey: 'k', messageKey: inbound(ws, 'x').id, subject: 'Re: hello', inboundBody: 'What does it cost?',
  triage, overrideAgent: agent(ws), inboundReceivedAt: now(), threadHasWorkspaceOutbound: true,
  leadBaseRecord: { id: ws === A ? 'l1' : 'l2', email: 'sam@prospect.com' },
});

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('two workspaces, one email: one automatic reply, the other waits and says why', async () => {
    seed({ accounts: both(), messages: msgs() });
    const first = await answer(A);
    const second = await answer(B);
    assert.strictEqual(first.outcome, 'auto_replied');
    assert.strictEqual(second.outcome, 'drafted');
    assert.strictEqual(second.heldBecause, 'other_workspace');
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].workspaceId, A);
    assert.strictEqual(db.tables.ai_reply_drafts.find((d) => d.workspace_id === B).status, 'pending');
    assert.match(await agentReplyNote(B, 'k'), /also connected in another workspace/);
  });

  await t('both syncing at the same moment still send one', async () => {
    seed({ accounts: both(), messages: msgs() });
    const results = await Promise.all([answer(A), answer(B)]);
    assert.strictEqual(results.filter((r) => r.outcome === 'auto_replied').length, 1);
    assert.strictEqual(sent.length, 1);
  });

  await t('the workspace that holds the claim may ask again', async () => {
    seed({ accounts: both(), messages: msgs() });
    const key = inbound(A, 'x').id;
    assert.strictEqual(await mayAnswerAutomatically(db, { workspaceId: A, messageKey: key }), true);
    assert.strictEqual(await mayAnswerAutomatically(db, { workspaceId: A, messageKey: key }), true);
    assert.strictEqual(await mayAnswerAutomatically(db, { workspaceId: B, messageKey: inbound(B, 'x').id }), false);
  });

  await t('the workspace that sent the email they reply to answers it, even if it syncs second', async () => {
    seed({
      accounts: both(),
      messages: [
        inbound(A, 'acc-a', { in_reply_to: '<out-1@acme.com>' }),
        inbound(B, 'acc-b', { in_reply_to: '<out-1@acme.com>' }),
        { id: 'out', workspace_id: A, email_account_id: 'acc-a', thread_key: 'k', direction: 'outbound', message_id: '<out-1@acme.com>', received_at: '2026-01-01T00:00:00Z' },
      ],
    });
    assert.strictEqual(await mayAnswerAutomatically(db, { workspaceId: B, messageKey: inbound(B, 'x').id }), false);
    assert.strictEqual(await mayAnswerAutomatically(db, { workspaceId: A, messageKey: inbound(A, 'x').id }), true);
  });

  await t('a mailbox in one workspace, or disconnected in the other, is unaffected and claims nothing', async () => {
    seed({ accounts: [both()[0]], messages: msgs() });
    assert.strictEqual((await answer(A)).outcome, 'auto_replied');
    assert.strictEqual(db.tables.worker_locks.length, 0);
    seed({ accounts: both('disconnected'), messages: msgs() });
    assert.strictEqual((await answer(A)).outcome, 'auto_replied');
    assert.strictEqual(db.tables.worker_locks.length, 0);
  });

  await t('if the claim cannot be made, a shared mailbox waits for a person', async () => {
    seed({ accounts: both(), messages: msgs() });
    db.rpc = async () => ({ data: null, error: { message: 'down' } });
    assert.strictEqual((await answer(A)).outcome, 'drafted');
    assert.strictEqual(sent.length, 0);
  });

  await t('the workspace assistant on autopilot queues one answer, not two', async () => {
    seed({ accounts: both(), messages: msgs() });
    for (const ws of [A, B]) {
      await answerByAutopilot({
        admin: db, account: { workspace_id: ws, email: 'me@acme.com' }, threadKey: 'k', triggerMessageId: inbound(ws, 'x').id,
        matchedLead: { id: null, leads: { email: 'sam@prospect.com' } }, fromEmail: 'sam@prospect.com', replyText: 'What does it cost?',
        classification: { detected_intent: 'interested', confidence: 0.95 }, settings: { max_autopilot_replies_per_thread: 3 },
      });
    }
    const status = (ws) => db.tables.ai_reply_drafts.find((d) => d.workspace_id === ws).status;
    assert.deepStrictEqual([status(A), status(B)], ['scheduled', 'pending']);
  });

  console.log(`${ok}/7`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
