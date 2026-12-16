/**
 * Lead Discovery "save and add to campaign": enrollments carry the workspace, skip the
 * blocklist/unsubscribed, honour "skip if in another campaign", and don't duplicate.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_lead_discovery_enroll.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const { saveDiscoveredLeads } = require(path.join(root, 'lib/lead-gen/waterfall.ts'));

const lead = (email, extra = {}) => ({ id: email, first_name: 'A', last_name: 'B', full_name: 'A B', email, company: 'Co', domain: email.split('@')[1], source_provider: 'apollo', ...extra });
const seed = (campaignExtra = {}) => createFakeSupabase({
  leads: [{ id: 'L-old', workspace_id: 'w1', email: 'old@acme.com' }],
  campaigns: [{ id: 'c1', workspace_id: 'w1', skip_if_in_other_campaign: false, ...campaignExtra }, { id: 'c9', workspace_id: 'w2' }],
  campaign_leads: [{ id: 'cl0', workspace_id: 'w1', campaign_id: 'c1', lead_id: 'L-old', status: 'sent' }],
  global_blocklist: [
    { id: 'b1', workspace_id: 'w1', value: 'unsub@acme.com', resubscribed_at: null },
    { id: 'b2', workspace_id: 'w1', value: 'blocked.io', resubscribed_at: null },
    { id: 'b3', workspace_id: 'w1', value: 'back@acme.com', resubscribed_at: '2026-12-01T00:00:00Z' },
    { id: 'b4', workspace_id: 'w2', value: 'new@acme.com', resubscribed_at: null },
  ],
});
let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('enrolls with workspace_id, skips blocklist and unsubscribes, keeps resubscribed', async () => {
    const db = seed();
    const r = await saveDiscoveredLeads({
      supabase: db, workspaceId: 'w1', campaignId: 'c1',
      leads: [lead('new@acme.com'), lead('unsub@acme.com'), lead('ceo@blocked.io'), lead('back@acme.com'), lead('old@acme.com'), lead('preview+x@acme.com')],
    });
    const rows = db.tables.campaign_leads.filter((r) => r.id !== 'cl0');
    for (const row of rows) assert.strictEqual(row.workspace_id, 'w1', 'every enrollment must carry workspace_id');
    const enrolledEmails = rows.map((row) => db.tables.leads.find((l) => l.id === row.lead_id).email).sort();
    assert.deepStrictEqual(enrolledEmails, ['back@acme.com', 'new@acme.com']);
    assert.strictEqual(r.enrolledCount, 2);
    assert.strictEqual(r.blockedCount, 2);
    assert.strictEqual(r.skippedPreviewCount, 1);
    assert.strictEqual(db.tables.campaign_leads.find((x) => x.id === 'cl0').status, 'sent', 'existing enrollment untouched');
  });
  await t('"skip if in another campaign" is honoured', async () => {
    const db = seed({ skip_if_in_other_campaign: true });
    db.tables.leads.push({ id: 'L-busy', workspace_id: 'w1', email: 'busy@acme.com' });
    db.tables.campaign_leads.push({ id: 'cl5', workspace_id: 'w1', campaign_id: 'c2', lead_id: 'L-busy', status: 'pending' });
    const r = await saveDiscoveredLeads({ supabase: db, workspaceId: 'w1', campaignId: 'c1', leads: [lead('busy@acme.com'), lead('fresh@acme.com')] });
    assert.strictEqual(r.enrolledCount, 1);
    assert.strictEqual(r.skippedOtherCampaignCount, 1);
  });
  await t('another workspace\'s campaign is refused', async () => {
    const db = seed();
    await assert.rejects(saveDiscoveredLeads({ supabase: db, workspaceId: 'w1', campaignId: 'c9', leads: [lead('x@acme.com')] }), /not found/);
    assert.strictEqual(db.tables.campaign_leads.length, 1);
  });
  await t('saving twice does not double-enroll', async () => {
    const db = seed();
    await saveDiscoveredLeads({ supabase: db, workspaceId: 'w1', campaignId: 'c1', leads: [lead('new@acme.com')] });
    const r2 = await saveDiscoveredLeads({ supabase: db, workspaceId: 'w1', campaignId: 'c1', leads: [lead('new@acme.com')] });
    assert.strictEqual(r2.enrolledCount, 0);
    assert.strictEqual(db.tables.campaign_leads.filter((x) => x.campaign_id === 'c1').length, 2);
  });
  console.log(`${ok}/4 lead discovery enroll checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
