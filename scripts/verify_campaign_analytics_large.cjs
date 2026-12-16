/**
 * Campaign analytics on a campaign larger than the API's 1,000-row default:
 * totals, opens and bounce counts must cover every row.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_campaign_analytics_large.cjs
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
const { GET } = require(path.join(root, 'app/api/email/campaigns/[id]/analytics/route.ts'));
const CID = '22222222-2222-4222-8222-222222222222';
const pad = (i) => String(i).padStart(5, '0');
const today = new Date().toISOString();

(async () => {
  const cls = [], leads = [], events = [], bounces = [], messages = [];
  for (let i = 0; i < 1500; i++) {
    leads.push({ id: `L${pad(i)}`, workspace_id: 'w1', email: `p${i}@acme.com` });
    const row = { id: `C${pad(i)}`, workspace_id: 'w1', campaign_id: CID, lead_id: `L${pad(i)}`, status: 'sent', current_step_order: 1, crm_status: null, sent_at: today, replied_at: null, bounced_at: null };
    if (i >= 1100 && i < 1150) Object.assign(row, { status: 'replied', replied_at: today });
    if (i >= 1150 && i < 1300) Object.assign(row, { status: 'bounced', bounced_at: today, bounce_type: i < 1250 ? 'hard' : 'soft' });
    cls.push(row);
    events.push({ id: `E${pad(i)}`, workspace_id: 'w1', campaign_id: CID, campaign_lead_id: row.id, event_type: 'open', is_bot: false, occurred_at: today });
    messages.push({ id: `M${pad(i)}`, workspace_id: 'w1', campaign_id: CID });
  }
  for (let i = 1150; i < 1300; i++) {
    bounces.push({ id: `B${pad(i)}`, workspace_id: 'w1', campaign_id: CID, lead_email: `p${i}@acme.com`, occurred_at: `2026-12-${String(1 + (i % 15)).padStart(2, '0')}T00:00:00Z`, step_order: 1, bounce_type: i < 1250 ? 'hard' : 'soft', bounce_reason: 'invalid_recipient' });
  }
  db = createFakeSupabase(
    {
      campaigns: [{ id: CID, workspace_id: 'w1', name: 'Big', status: 'active' }],
      campaign_steps: [{ id: 's1', campaign_id: CID, step_order: 1, schedule_mode: 'delay', variants: [] }],
      campaign_leads: cls, leads, email_tracking_events: events, campaign_bounce_events: bounces, messages,
    },
    {},
    { maxRows: 1000 }
  );
  const res = await GET(new NextRequest(`http://l/api/email/campaigns/${CID}/analytics`), { params: Promise.resolve({ id: CID }) });
  const body = await res.json();
  assert.strictEqual(res.status, 200, JSON.stringify(body).slice(0, 300));
  const m = body.metrics;
  assert.strictEqual(m.total_enrolled, 1500);
  assert.strictEqual(m.total_sent, 1500);
  assert.strictEqual(m.total_replied, 50);
  assert.strictEqual(m.total_bounced, 150);
  console.log('ok totals cover all 1,500 leads');
  assert.strictEqual(m.total_opened, 1500);
  console.log('ok opens cover all 1,500 tracking events');
  assert.strictEqual(m.hard_bounces, 100);
  assert.strictEqual(m.soft_bounces, 50);
  assert.strictEqual(body.bounce_events.length, 100);
  assert.ok(body.bounce_events[0].occurred_at >= body.bounce_events[99].occurred_at, 'newest first');
  console.log('ok bounce split counts all 150, list shows newest 100');
  assert.strictEqual(m.messages_count, 1500);
  assert.strictEqual(body.data_truncated, false);
  console.log('ok message count is exact');

  // Old-style fallback: no bounce events, email filled from leads.
  db.tables.campaign_bounce_events = [];
  const res2 = await GET(new NextRequest(`http://l/api/email/campaigns/${CID}/analytics`), { params: Promise.resolve({ id: CID }) });
  const b2 = await res2.json();
  assert.strictEqual(b2.metrics.hard_bounces + b2.metrics.soft_bounces, 150);
  assert.ok(b2.bounce_events.every((e) => /@acme\.com$/.test(e.lead_email) && !('lead_id' in e)));
  console.log('ok fallback bounces carry the lead email');
  console.log('5/5 campaign analytics checks passed');
})().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
