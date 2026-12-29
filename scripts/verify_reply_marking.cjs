/**
 * Marks a lead as replied when a person answers, whatever inbox they answer to:
 *  - Gmail sync passes '' for headers a message doesn't have; that is not an auto-reply
 *  - "stop on reply" off keeps the sequence going, an opt-out stays an opt-out
 *  - a person writing after their own auto-reply counts as a reply
 *  - a Gmail message that can't be read is tried again and never silently skipped
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_reply_marking.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
for (const k of ['GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY']) delete process.env[k];
global.fetch = async () => { throw new Error('no network in this test'); };

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
let db;
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
const { processIncomingSupabaseMessage, fetchGmailMessage, GmailFetchFailedError } = require(path.join(root, 'lib/email/supabase-reply-sync.ts'));
const { detectRfcAutoReply } = require(path.join(root, 'lib/email/reply-suppression.ts'));

const WS = 'ws1';
// what the Gmail sync passes for an ordinary reply: every header it looks for, '' when absent
const gmailHeaders = (extra = {}) => ({ 'auto-submitted': '', 'x-autoreply': '', precedence: '', 'x-auto-response-suppress': '', 'list-unsubscribe': '', ...extra });
const longAgo = '2026-12-01T10:00:00.000Z'; // older than the automation limit: status changes, no AI or alerts

async function reply({ lead = {}, campaign = {}, headers = gmailHeaders(), body = 'Sounds good, can you send me the details?' } = {}) {
  db = createFakeSupabase({
    campaigns: [{ id: 'c1', workspace_id: WS, name: 'Seed', status: 'active', stop_on_reply: true, stop_on_auto_reply: false, ...campaign }],
    email_accounts: [{ id: 'i1', workspace_id: WS, email: 'me@sender.com' }],
    leads: [{ id: 'l1', workspace_id: WS, email: 'sam@prospect.com', first_name: 'Sam' }],
    campaign_leads: [{
      id: 'cl1', campaign_id: 'c1', workspace_id: WS, lead_id: 'l1', status: 'pending', current_step_order: 2,
      next_send_at: '2026-12-05T10:00:00.000Z', sent_at: '2026-11-30T10:00:00.000Z', assigned_account_id: 'i1',
      root_message_id: '<r1@sender.com>', last_message_id: '<r1@sender.com>', thread_id: 't1', replied_at: null, ...lead,
    }],
    messages: [{ id: 'm0', workspace_id: WS, campaign_id: 'c1', campaign_lead_id: 'cl1', lead_id: 'l1', email_account_id: 'i1', direction: 'outbound', message_id: '<r1@sender.com>', thread_key: '<r1@sender.com>', received_at: '2026-11-30T10:00:00.000Z' }],
  });
  await processIncomingSupabaseMessage({
    account: { id: 'i1', workspace_id: WS, email: 'me@sender.com', provider: 'google_oauth' },
    from: 'Sam <sam@prospect.com>', subject: 'Re: Hello Sam', messageId: '<a1@prospect.com>',
    inReplyTo: '<r1@sender.com>', references: '<r1@sender.com>', threadId: 't1', snippet: body, bodyText: body, bodyHtml: null,
    headers, receivedAt: longAgo,
  });
  return db.tables.campaign_leads[0];
}

let ok = 0;
const real = { log: console.log, warn: console.warn, error: console.error, info: console.info };
const t = async (name, fn) => {
  console.warn = console.error = console.log = console.info = () => {};
  try { await fn(); } finally { Object.assign(console, real); }
  ok++; console.log('ok', name);
};

(async () => {
  await t('empty headers never make a message an auto-reply; real ones still do', () => {
    const base = { fromEmail: 'sam@prospect.com', subject: 'Re: Hello', body: 'Sounds good' };
    assert.strictEqual(detectRfcAutoReply({ ...base, headers: gmailHeaders() }), false);
    assert.strictEqual(detectRfcAutoReply({ ...base, headers: { 'Auto-Submitted': 'no' } }), false);
    assert.strictEqual(detectRfcAutoReply({ ...base, headers: { 'Auto-Submitted': 'auto-replied' } }), true);
  });

  await t('a reply in a Google inbox marks the lead replied and stops the sequence', async () => {
    const lead = await reply();
    assert.strictEqual(lead.status, 'replied');
    assert.strictEqual(lead.next_send_at, null);
    assert.ok(lead.replied_at);
  });

  await t('a real auto-reply still leaves the sequence running', async () => {
    const lead = await reply({ headers: gmailHeaders({ 'auto-submitted': 'auto-replied' }), body: 'I am out of office until Monday.' });
    assert.notStrictEqual(lead.status, 'replied');
  });

  await t('"stop on reply" off: the reply is recorded and the follow-ups go on', async () => {
    const lead = await reply({ campaign: { stop_on_reply: false } });
    assert.strictEqual(lead.status, 'pending');
    assert.strictEqual(lead.next_send_at, '2026-12-05T10:00:00.000Z');
    assert.ok(lead.replied_at);
  });

  await t('a reply from someone who unsubscribed does not undo the unsubscribe', async () => {
    assert.strictEqual((await reply({ lead: { status: 'unsubscribed', next_send_at: null } })).status, 'unsubscribed');
  });

  await t('a person answering after their auto-reply counts as replied', async () => {
    assert.strictEqual((await reply({ lead: { status: 'auto_replied', replied_at: '2026-11-30T11:00:00.000Z' } })).status, 'replied');
  });

  const gmail = (answers) => {
    let calls = 0;
    return { calls: () => calls, users: { messages: { get: async () => { const a = answers[Math.min(calls++, answers.length - 1)]; if (a instanceof Error) throw a; return a; } } } };
  };
  const err = (status) => Object.assign(new Error('gmail ' + status), { status });
  await t('Gmail: a passing error is tried again, a deleted message is skipped, a lasting error is raised', async () => {
    const flaky = gmail([err(503), { data: { id: 'x' } }]);
    assert.strictEqual((await fetchGmailMessage(flaky, 'x', 3, 1)).data.id, 'x');
    assert.strictEqual(await fetchGmailMessage(gmail([err(404)]), 'x', 3, 1), null);
    const down = gmail([err(500)]);
    await assert.rejects(fetchGmailMessage(down, 'x', 3, 1), GmailFetchFailedError);
    assert.strictEqual(down.calls(), 3);
  });

  console.log(`\n${ok}/7 reply marking checks passed`);
  process.exit(0);
})().catch((e) => { Object.assign(console, real); console.error('FAIL', e); process.exit(1); });
