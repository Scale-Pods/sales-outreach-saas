/**
 * Lead Discovery -> campaign field mapping: finds the campaign {{variables}} saved leads
 * would leave empty, and fills them from the chosen lead field on save.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_lead_field_mapping.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const fm = require(path.join(root, 'lib/lead-gen/field-mapping.ts'));
const { saveDiscoveredLeads } = require(path.join(root, 'lib/lead-gen/waterfall.ts'));
const { renderEmailTemplate } = require(path.join(root, 'lib/email/spintax.ts'));
let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

(async () => {
  await t('finds only variables saved leads would leave empty', async () => {
    const vars = fm.findCampaignVariablesNeedingMapping([
      { variants: [{ subject: 'Hi {{first_name}} at {{companyName}}', body: '{{niche | "your space"}} in {{city}}. {{custom_variables.pain_point}} {{RANDOM | a | b}} {{signature}}' }] },
      { body: 'Re {{industry}} {{bad name}} {{icebreaker}}' },
    ]);
    assert.deepStrictEqual(vars, ['icebreaker', 'niche', 'pain_point']);
  });
  await t('sanitizes the map', async () => {
    assert.deepStrictEqual(
      fm.sanitizeFieldMap({ niche: 'industry', '1bad': 'industry', x: 'password', ok_two: 'technologies' }),
      { niche: 'industry', ok_two: 'technologies' }
    );
    assert.deepStrictEqual(fm.sanitizeFieldMap('nope'), {});
  });
  await t('new and existing leads get the mapped variable; existing values are kept', async () => {
    const db = createFakeSupabase({
      leads: [
        { id: 'L1', workspace_id: 'w1', email: 'old@acme.com', custom_variables: { niche: 'kept' } },
        { id: 'L2', workspace_id: 'w1', email: 'old2@acme.com', custom_variables: {} },
      ],
      campaigns: [{ id: 'c1', workspace_id: 'w1', skip_if_in_other_campaign: false }],
      campaign_leads: [],
      global_blocklist: [],
    });
    const lead = (email, extra) => ({ id: email, first_name: 'A', last_name: 'B', full_name: 'A B', email, company: 'Co', domain: 'acme.com', source_provider: 'apollo', ...extra });
    await saveDiscoveredLeads({
      supabase: db, workspaceId: 'w1', campaignId: 'c1',
      fieldMap: { niche: 'industry', stack: 'technologies', evil: 'password' },
      leads: [
        lead('new@acme.com', { industry: 'Logistics', technologies: ['HubSpot', 'Stripe'] }),
        lead('old@acme.com', { industry: 'Retail' }),
        lead('old2@acme.com', { industry: 'Health' }),
      ],
    });
    const byEmail = Object.fromEntries(db.tables.leads.map((l) => [l.email, l]));
    assert.strictEqual(byEmail['new@acme.com'].custom_variables.niche, 'Logistics');
    assert.strictEqual(byEmail['new@acme.com'].custom_variables.stack, 'HubSpot, Stripe');
    assert.ok(!('evil' in byEmail['new@acme.com'].custom_variables));
    assert.strictEqual(byEmail['old@acme.com'].custom_variables.niche, 'kept');
    assert.strictEqual(byEmail['old2@acme.com'].custom_variables.niche, 'Health');
    // and the email actually renders with it
    assert.strictEqual(renderEmailTemplate('Hi {{niche | "there"}}', byEmail['new@acme.com']), 'Hi Logistics');
    assert.strictEqual(db.tables.campaign_leads.length, 3);
  });
  await t('no map: nothing extra written, existing leads untouched', async () => {
    const db = createFakeSupabase({ leads: [{ id: 'L1', workspace_id: 'w1', email: 'old@acme.com', custom_variables: {} }], campaigns: [], campaign_leads: [], global_blocklist: [] });
    await saveDiscoveredLeads({ supabase: db, workspaceId: 'w1', leads: [{ first_name: 'A', last_name: 'B', full_name: 'A B', email: 'old@acme.com', title: '', company: '', domain: '', location: '', industry: 'X', source_provider: 'apollo' }] });
    assert.deepStrictEqual(db.tables.leads[0].custom_variables, {});
  });
  console.log(`${ok}/4 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
