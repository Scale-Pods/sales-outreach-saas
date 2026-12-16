/**
 * Re-importing leads must not blank out stored fields.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_lead_reimport.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...(require.cache[file]?.exports || {}), ...exports } };
};
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1' } }) });
mock('lib/email/workspace.ts', { getActiveWorkspace: async () => ({ id: 'ws1' }), handleWorkspaceError: () => null });
mock('lib/email/rate-limit.ts', { enforcePersistentRateLimit: async () => null, enforceRateLimit: () => null });
mock('lib/email/quotas.ts', {
  enforceLeadQuotaBeforeInsert: async (_w, emails) => ({ allowed: true, attempted_new_leads: emails.length, existing_leads: 0, current_leads: 0, max_leads: -1, remaining_leads: 1e9 }),
  getWorkspaceLeadQuotaStatus: async () => ({ current_leads: 1, max_leads: -1, remaining_leads: 1e9 }),
});
mock('lib/email/suppression.ts', { findActiveSuppressions: async () => [] });

const { mergeImportedLead } = require(path.join(root, 'lib/email/lead-merge.ts'));
const { POST } = require(path.join(root, 'app/api/email/leads/route.ts'));
const { NextRequest } = require('next/server');

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };
const req = (body) => new NextRequest('http://localhost/api/email/leads', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

(async () => {
  await t('merge keeps stored values for empty cells and updates filled ones', () => {
    const m = mergeImportedLead(
      { first_name: 'Sam', phone: '+1 555', job_title: 'CTO', custom_variables: { icebreaker: 'Loved your talk', city: 'Austin' } },
      { email: 'sam@p.com', first_name: null, phone: '', job_title: 'CEO', custom_variables: { city: 'Denver', icebreaker: '' } }
    );
    assert.strictEqual(m.first_name, 'Sam');
    assert.strictEqual(m.phone, '+1 555');
    assert.strictEqual(m.job_title, 'CEO');
    assert.deepStrictEqual(m.custom_variables, { icebreaker: 'Loved your talk', city: 'Denver' });
  });

  await t('a new lead is written as given', () => {
    const row = { email: 'n@p.com', first_name: 'N', custom_fields: {} };
    assert.strictEqual(mergeImportedLead(null, row), row);
  });

  await t('re-uploading through the import endpoint keeps stored fields', async () => {
    db = createFakeSupabase({
      leads: [{ id: 'l1', workspace_id: 'ws1', email: 'sam@p.com', first_name: 'Sam', last_name: 'Lee', company: 'Acme', phone: '+1 555', job_title: 'CTO', website: 'acme.com', custom_fields: { source: 'webinar' }, custom_variables: { icebreaker: 'Loved your talk' } }],
      global_blocklist: [],
    });
    const res = await POST(req({ leads: [{ email: 'SAM@p.com', job_title: 'CEO' }, { email: 'new@p.com', first_name: 'Nia' }] }));
    const json = await res.json();
    assert.strictEqual(res.status, 200, JSON.stringify(json));
    const sam = db.tables.leads.find((l) => l.email === 'sam@p.com');
    assert.strictEqual(sam.id, 'l1');
    assert.strictEqual(sam.first_name, 'Sam');
    assert.strictEqual(sam.phone, '+1 555');
    assert.strictEqual(sam.company, 'Acme');
    assert.strictEqual(sam.job_title, 'CEO');
    assert.deepStrictEqual(sam.custom_variables, { icebreaker: 'Loved your talk' });
    assert.deepStrictEqual(sam.custom_fields, { source: 'webinar' });
    assert.ok(db.tables.leads.find((l) => l.email === 'new@p.com' && l.first_name === 'Nia'));
  });

  console.log(`${ok}/3 lead re-import checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
