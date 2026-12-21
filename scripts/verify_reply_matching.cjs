/**
 * Checks how an incoming email is matched to a campaign when its headers don't say.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_reply_matching.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const { findMatchingSupabaseLead, pickContactedCandidate } = require(path.join(__dirname, '..', 'lib/email/supabase-reply-sync.ts'));

const WS = 'ws1';
const db = (campaignLeads, leadEmail = 'Sam@Prospect.com') =>
  createFakeSupabase({
    leads: [{ id: 'l1', workspace_id: WS, email: leadEmail }],
    campaigns: [{ id: 'old' }, { id: 'new' }, { id: 'other' }],
    campaign_leads: campaignLeads.map((c) => ({ workspace_id: WS, lead_id: 'l1', ...c })),
  });
let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('newer campaign that never emailed the lead is not matched', async () => {
    const admin = db([
      { id: 'cl-old', campaign_id: 'old', created_at: '2026-12-01T00:00:00Z', sent_at: '2026-12-10T00:00:00Z', last_message_id: '<a@x>', last_subject: 'Quick idea', assigned_account_id: 'i1' },
      { id: 'cl-new', campaign_id: 'new', created_at: '2026-12-15T00:00:00Z', status: 'pending' },
    ]);
    const m = await findMatchingSupabaseLead(admin, WS, { fromEmail: 'sam@prospect.com', subject: 'Hello' });
    assert.strictEqual(m && m.id, 'cl-old');
  });

  await t('lead never emailed by any campaign stays unmatched', async () => {
    const admin = db([{ id: 'cl-new', campaign_id: 'new', created_at: '2026-12-15T00:00:00Z', status: 'pending' }]);
    const m = await findMatchingSupabaseLead(admin, WS, { fromEmail: 'sam@prospect.com', subject: 'Hello' });
    assert.strictEqual(m, null);
  });

  await t('same subject wins over the most recent send', async () => {
    const admin = db([
      { id: 'a', campaign_id: 'old', created_at: '2026-12-01T00:00:00Z', sent_at: '2026-12-05T00:00:00Z', root_message_id: '<a@x>', last_subject: 'Quick idea' },
      { id: 'b', campaign_id: 'new', created_at: '2026-12-02T00:00:00Z', sent_at: '2026-12-12T00:00:00Z', root_message_id: '<b@x>', last_subject: 'Something else' },
    ]);
    const m = await findMatchingSupabaseLead(admin, WS, { fromEmail: 'sam@prospect.com', subject: 'RE: Quick idea' });
    assert.strictEqual(m.id, 'a');
  });

  await t('without a subject match, the inbox that got the reply wins', async () => {
    const admin = db([
      { id: 'a', campaign_id: 'old', created_at: '2026-12-01T00:00:00Z', sent_at: '2026-12-05T00:00:00Z', root_message_id: '<a@x>', assigned_account_id: 'i1' },
      { id: 'b', campaign_id: 'new', created_at: '2026-12-02T00:00:00Z', sent_at: '2026-12-12T00:00:00Z', root_message_id: '<b@x>', assigned_account_id: 'i2' },
    ]);
    const m = await findMatchingSupabaseLead(admin, WS, { fromEmail: 'sam@prospect.com', subject: 'hey', receivingAccountId: 'i1' });
    assert.strictEqual(m.id, 'a');
    const m2 = await findMatchingSupabaseLead(admin, WS, { fromEmail: 'sam@prospect.com', subject: 'hey' });
    assert.strictEqual(m2.id, 'b', 'falls back to the most recent send');
  });

  await t('lead email stored with capitals still matches', async () => {
    const admin = db([{ id: 'a', campaign_id: 'old', created_at: '2026-12-01T00:00:00Z', sent_at: '2026-12-05T00:00:00Z', root_message_id: '<a@x>' }], 'SAM@PROSPECT.COM');
    const m = await findMatchingSupabaseLead(admin, WS, { fromEmail: 'sam@prospect.com' });
    assert.strictEqual(m.id, 'a');
  });

  await t('header match still comes first', async () => {
    const admin = db([
      { id: 'a', campaign_id: 'old', created_at: '2026-12-01T00:00:00Z', sent_at: '2026-12-05T00:00:00Z', root_message_id: '<a@x>', last_message_id: '<a2@x>' },
      { id: 'b', campaign_id: 'new', created_at: '2026-12-02T00:00:00Z', sent_at: '2026-12-12T00:00:00Z', root_message_id: '<b@x>' },
    ]);
    const m = await findMatchingSupabaseLead(admin, WS, { fromEmail: 'sam@prospect.com', inReplyTo: '<a2@x>' });
    assert.strictEqual(m.id, 'a');
  });

  await t('bounce notice only matches a contacted campaign', async () => {
    const admin = db([
      { id: 'a', campaign_id: 'old', created_at: '2026-12-01T00:00:00Z', sent_at: '2026-12-05T00:00:00Z', root_message_id: '<a@x>' },
      { id: 'b', campaign_id: 'new', created_at: '2026-12-15T00:00:00Z', status: 'pending' },
    ]);
    const m = await findMatchingSupabaseLead(admin, WS, { fromEmail: 'mailer-daemon@google.com', isBounce: true, bodyText: 'Delivery to sam@prospect.com failed' });
    assert.strictEqual(m.id, 'a');
  });

  await t('picker handles empty input', async () => {
    assert.strictEqual(pickContactedCandidate([]), null);
  });

  console.log(`${ok}/8 reply matching checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
