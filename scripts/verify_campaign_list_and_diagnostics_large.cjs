/**
 * Campaigns list (row fallback when the metrics RPC is missing) and the AI's
 * 11-point campaign check must count past the 1,000-row default.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_campaign_list_and_diagnostics_large.cjs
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
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: 'w1' }) });
mock('lib/email/quotas.ts', { getWorkspaceQuota: async () => ({ monthly_sends_used: 0, max_monthly_sends: 100000 }) });
const { NextRequest } = require('next/server');
const pad = (i) => String(i).padStart(5, '0');
const now = new Date().toISOString();
(async () => {
  const campaigns = [], steps = [], accounts = [], cls = [], leads = [], events = [];
  // 300 campaigns x 4 steps = 1,200 step rows; campaign K0 has 1,500 leads.
  for (let c = 0; c < 300; c++) {
    const id = `K${c}`;
    campaigns.push({ id, workspace_id: 'w1', name: id, status: 'active', created_at: now, enable_esp_matching: false });
    for (let s = 1; s <= 4; s++) steps.push({ id: `${id}-s${s}`, campaign_id: id, workspace_id: 'w1', step_order: s, subject: 'Hi', body_text: 'Hi' });
    accounts.push({ campaign_id: id, email_account_id: `A${c % 5}`, workspace_id: 'w1' });
  }
  for (let i = 0; i < 1500; i++) {
    leads.push({ id: `L${pad(i)}`, workspace_id: 'w1', email: `p${i}@x.com`, esp_type: 'google' });
    cls.push({ id: `C${pad(i)}`, workspace_id: 'w1', campaign_id: 'K0', lead_id: `L${pad(i)}`, status: i < 1200 ? 'sent' : 'pending', sent_at: i < 1200 ? now : null, next_send_at: now, crm_status: null });
    if (i < 1100) events.push({ id: `E${pad(i)}`, workspace_id: 'w1', campaign_id: 'K0', campaign_lead_id: `C${pad(i)}`, event_type: 'open', is_bot: false });
  }
  db = createFakeSupabase(
    { campaigns, campaign_steps: steps, campaign_accounts: accounts, campaign_leads: cls, leads, email_tracking_events: events, email_accounts: [] },
    { campaign_list_metrics: () => ({ data: null, error: { code: '42883', message: 'function campaign_list_metrics does not exist' } }) },
    { maxRows: 1000 }
  );
  const { GET } = require(path.join(root, 'app/api/email/campaigns/route.ts'));
  const res = await GET(new NextRequest('http://l/api/email/campaigns'));
  const body = await res.json();
  assert.strictEqual(res.status, 200, JSON.stringify(body).slice(0, 300));
  const byId = Object.fromEntries(body.campaigns.map((c) => [c.id, c]));
  assert.ok(body.campaigns.every((c) => c.steps_count === 4), 'some campaigns lost steps past row 1,000');
  console.log('ok every campaign shows all 4 steps (1,200 step rows)');
  assert.strictEqual(byId.K0.leads_count, 1500);
  assert.strictEqual(byId.K0.sent_count, 1200);
  assert.strictEqual(byId.K0.open_count, 1100);
  console.log('ok fallback counts cover all 1,500 leads and opens');

  const { runElevenPointDiagnostics } = require(path.join(root, 'lib/email/ai-ops-agent.ts'));
  const diag = await runElevenPointDiagnostics('w1', 'K0');
  const leadRow = diag.checks.find((c) => /1500 total \(300 pending/.test(c.setting));
  assert.ok(leadRow, 'lead check did not count all 1,500: ' + JSON.stringify(diag.checks.map((c) => c.setting)));
  console.log('ok AI campaign check counts all 1,500 leads');
  console.log('3/3 campaign list & diagnostics checks passed');
})().catch((e) => { console.error('FAIL', e.message || e); process.exit(1); });
