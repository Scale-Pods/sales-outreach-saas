/**
 * Every status the lead edit form offers is one the database accepts, and the save route takes
 * exactly those. Run: npm test -- lead_statuses
 */
require('tsx/cjs');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { CAMPAIGN_LEAD_STATUSES, CRM_STAGES } = require(path.join(root, 'lib/email/lead-statuses.ts'));

// the newest migration that sets each rule
const dir = path.join(root, 'supabase/migrations/email');
const allowed = (column) => {
  let found;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    const m = sql.match(new RegExp(`ADD CONSTRAINT campaign_leads_${column}_check[\\s\\S]*?;`, 'i'));
    if (m) found = m[0].replace(/::text/g, '').match(/'[^']+'/g).map((v) => v.slice(1, -1)).sort();
  }
  assert.ok(found, `no rule found for ${column}`);
  return found;
};

assert.deepStrictEqual(CAMPAIGN_LEAD_STATUSES.map((s) => s.value).sort(), allowed('status'));
assert.deepStrictEqual(CRM_STAGES.map((s) => s.value).sort(), allowed('crm_status'));
console.log('ok the choices match what the database accepts');
const route = fs.readFileSync(path.join(root, 'app/api/email/campaigns/[id]/leads/[leadId]/route.ts'), 'utf8');
const view = fs.readFileSync(path.join(root, 'components/email/SupabaseCampaignsView.tsx'), 'utf8');
assert.ok(route.includes('CAMPAIGN_LEAD_STATUSES') && route.includes('CRM_STAGES'));
assert.ok(view.includes('options={[...CAMPAIGN_LEAD_STATUSES]}') && view.includes('options={[...CRM_STAGES]}'));
console.log('ok the form and the save route use the same list');
