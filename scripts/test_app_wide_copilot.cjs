/**
 * The app-wide AI copilot: the shared business profile, which asks cost credits, and that nothing
 * approved in the sidebar starts or sends a campaign. No database, AI or provider is called.
 * Run: node scripts/test_app_wide_copilot.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => { const f = require.resolve(path.join(root, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
const load = (rel) => require(path.join(root, rel));

// a stand-in database that answers with made-up rows and records every write
const writes = [];
let tables = {};
const tableOf = (q) => q.split('?')[0];
const db = {
  get: async (q) => tables[tableOf(q)] ?? [],
  count: async (q) => (tables[tableOf(q)] ?? []).length,
  insert: async (table, rows) => {
    const list = [].concat(rows).map((r, i) => ({ id: `new-${writes.length}-${i}`, ...r }));
    writes.push({ table, rows: list });
    return list;
  },
  update: async (q, patch) => { writes.push({ table: tableOf(q), rows: [patch], update: true }); return [patch]; },
  remove: async () => [],
  rpc: async () => [],
};
class SupabaseError extends Error {}
mock('lib/supabase/admin.ts', { db, eq: (v) => `eq.${v}`, supabaseConfigured: () => true, SupabaseError });
mock('lib/email/audit-log.ts', { recordAuditLog: async () => {} });
let crmOn = true;
mock('lib/email/billing/quotas.ts', { getWorkspaceEntitlements: async () => ({ features: { sales_crm: crmOn } }) });
let fetched = 0;
global.fetch = async () => { fetched++; throw new Error('nothing may be called'); };

const { classifyIntentTier } = load('lib/ai/core/classifier.ts');
const { businessProfileFrom, withBusinessProfile } = load('lib/ai/business-profile.ts');
const { DEFAULT_AI_SETTINGS } = load('lib/email/ai-settings-defaults.ts');
const { fitSteps } = load('lib/ai/channel-tools/templates.ts');
const { executeChannelAction } = load('lib/ai/channel-tools/actions.ts');

const WS = '11111111-1111-4111-8111-111111111111';
const LEAD = '22222222-2222-4222-8222-222222222222';
const run = (channel, action_name, payload) =>
  executeChannelAction({ workspaceId: WS, userId: 'user-test', sessionId: 's', messageId: 'm', action: { channel, action_name, payload } });
let passed = 0;
const ok = (label) => { passed++; console.log(`✓ ${label}`); };

(async () => {
  for (const m of ['how do I create a WhatsApp campaign?', 'how do I move a deal to won?', 'what is a utility template', 'hi']) {
    assert.equal(classifyIntentTier({ message: m }).tier, 'free_chat', `"${m}" should be free`);
  }
  // a report that something is wrong is checked against their own data, not answered from a guide
  for (const m of ['How did my WhatsApp campaign do?', 'why are my whatsapp messages failing?', 'Create a WhatsApp campaign for the lead list Founders', 'Move Asha to meeting booked', 'Prepare an outreach for these leads']) {
    assert.equal(classifyIntentTier({ message: m }).tier, 'metered_agent', `"${m}" needs the workspace tools`);
  }
  ok('how-to questions stay free; asks about your own data or a draft use the tools');

  const startingTone = 'friendly';
  const setup = { company: 'Old name', config: { tone: 'short and warm', bookingLink: '' }, kb: { companyBrief: '' } };
  assert.deepEqual(withBusinessProfile(setup, null, true, startingTone), setup);
  const profile = businessProfileFrom(
    { company_name: 'Acme', offer_summary: 'Payroll for clinics', tone_guidelines: DEFAULT_AI_SETTINGS.tone_guidelines, booking_link: 'https://cal.com/your-team/demo' },
    { business_description: 'We help clinics.' },
  );
  assert.equal(profile.tone, '', 'the starting email tone is not theirs');
  assert.equal(profile.bookingLink, '', 'an example link is not a real one');
  const filled = withBusinessProfile(setup, profile, true, startingTone);
  assert.equal(filled.config.tone, 'short and warm', "WhatsApp's own tone wins");
  assert.equal(filled.company, 'Acme');
  assert.match(filled.kb.companyBrief, /Payroll for clinics/);
  const own = { ...setup, kb: { companyBrief: 'WhatsApp only brief' }, config: { tone: '', bookingLink: 'https://book.example.org/x' } };
  const kept = withBusinessProfile(own, { ...profile, bookingLink: 'https://other.example.org' }, false, startingTone);
  assert.equal(kept.kb.companyBrief, 'WhatsApp only brief');
  assert.equal(kept.config.bookingLink, 'https://book.example.org/x');
  ok('the business profile fills only what WhatsApp leaves empty, and nothing when it is off');

  const templates = [{ name: 'sales_hello', language: 'en', status: 'PENDING', category: 'MARKETING', body_text: 'Hi {{1}}' }];
  assert.ok('error' in fitSteps(templates, [{ template: 'sales_nope' }]));
  assert.ok('error' in fitSteps(templates, [{ template: 'sales_hello' }]), 'a blank left empty is refused');
  assert.match(fitSteps(templates, [{ template: 'sales_hello', params: ['{{first_name}}'] }]).warnings[0], /not approved/);
  ok('WhatsApp drafts use templates on the number, with every blank filled');

  tables = {
    lead_lists: [{ id: 'list-1', name: 'Founders' }],
    lead_list_members: [{ lead_id: LEAD }],
    leads: [{ id: LEAD, email: 'asha@example.com', first_name: 'Asha', last_name: 'Rao', company: 'Acme', phone_e164: '+15550100' }],
  };
  const made = await run('whatsapp', 'create_campaign_draft', {
    input: { name: 'Hello founders', timezone: 'Asia/Kolkata', send_days: ['mon'], send_window_start: '10:00', send_window_end: '17:00', stop_on_reply: true, steps: [{ template: 'sales_hello', language: 'en', params: ['{{first_name}}'], delay_days: 0 }] },
    audience: { lead_list: 'Founders' },
  });
  assert.match(made.summary, /draft/i);
  const campaigns = writes.filter((w) => w.table === 'campaigns');
  assert.ok(campaigns.length >= 1);
  assert.equal(campaigns[0].rows[0].status, 'draft');
  assert.ok(!writes.some((w) => w.rows.some((r) => r.status === 'active')), 'nothing is started');
  assert.ok(!writes.some((w) => /message|outbox|send/i.test(w.table)), 'nothing is queued or sent');
  ok('approving a WhatsApp card saves a draft and starts or sends nothing');

  writes.length = 0;
  tables = { leads: tables.leads, crm_deals: [] };
  const moved = await run('crm', 'set_deal_stage', { lead_id: LEAD, deal_id: null, stage: 'meeting_booked' });
  assert.match(moved.summary, /Created a deal/);
  assert.equal(writes.find((w) => w.table === 'crm_deals').rows[0].stage, 'meeting_booked');
  crmOn = false;
  await assert.rejects(run('crm', 'set_deal_stage', { lead_id: LEAD, stage: 'won' }));
  ok('a CRM card updates the deal, and is refused on a plan without the CRM');

  await assert.rejects(run('whatsapp', 'start_campaign', {}));
  assert.equal(fetched, 0);
  ok('there is no action that starts a campaign, and nothing was called outside');

  console.log(`${passed}/6 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
