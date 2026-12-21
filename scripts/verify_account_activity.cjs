/**
 * Inbox activity: counts past 1,000 rows, and opens of leads beyond the first 500.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_account_activity.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  const real = require(file);
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports } };
};
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1' } }) });
mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: 'w1' }) });
const { NextRequest } = require('next/server');
const { GET } = require(path.join(root, 'app/api/email/email-accounts/[id]/activity/route.ts'));
const pad = (i) => String(i).padStart(5, '0');
const now = new Date().toISOString();
const old = new Date(Date.now() - 30 * 86400_000).toISOString();
(async () => {
  const msgs = [], cls = [], events = [];
  for (let i = 0; i < 1500; i++) {
    msgs.push({ id: `M${pad(i)}`, workspace_id: 'w1', email_account_id: 'a1', direction: i < 1400 ? 'outbound' : 'inbound', created_at: now });
    const bounced = i >= 1400 ? now : i < 10 ? old : null;
    cls.push({ id: `C${pad(i)}`, workspace_id: 'w1', assigned_account_id: 'a1', status: bounced ? 'bounced' : 'sent', bounced_at: bounced });
    events.push({ id: `E${pad(i)}`, workspace_id: 'w1', campaign_lead_id: `C${pad(i)}`, event_type: 'open', is_bot: i % 10 === 0, occurred_at: now });
  }
  // Another inbox's lead and open must not count.
  cls.push({ id: 'X1', workspace_id: 'w1', assigned_account_id: 'a2', status: 'sent' });
  events.push({ id: 'EX', workspace_id: 'w1', campaign_lead_id: 'X1', event_type: 'open', is_bot: false, occurred_at: now });
  db = createFakeSupabase(
    { email_accounts: [{ id: 'a1', workspace_id: 'w1', email: 's@x.com' }], messages: msgs, campaign_leads: cls, email_tracking_events: events },
    {},
    { maxRows: 1000 }
  );
  const res = await GET(new NextRequest('http://l/api/email/email-accounts/a1/activity'), { params: Promise.resolve({ id: 'a1' }) });
  const body = await res.json();
  assert.strictEqual(res.status, 200, JSON.stringify(body));
  assert.strictEqual(body.summary.sent, 1400); console.log('ok sent counts all 1,400 messages');
  assert.strictEqual(body.summary.replied, 100); console.log('ok replies counted');
  assert.strictEqual(body.summary.bounced, 100); console.log('ok only this week\'s bounces');
  assert.strictEqual(body.summary.opened, 1350); console.log('ok human opens for every lead of this inbox');
  console.log('4/4 account activity checks passed');
})().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
