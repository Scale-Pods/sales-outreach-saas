/**
 * The one CRM for email and WhatsApp, with made-up data: the real CRM routes, the real reply handling and the
 * real Supabase client against an in-memory database, before and after 20270124_shared_crm.sql.
 * No Meta, no model, nothing sent. Run: npx tsx scripts/test_shared_crm.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');

process.env.SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

// ---------- an in-memory PostgREST: only what these calls use ----------
let tables;
/** false: the CRM script hasn't run, so its three columns don't exist */
let migrated = false;
const NEW = { crm_deals: ['contact_phone', 'source_channel'], workspaces: ['crm_auto_deals'] };
const writes = [];
let nextId = 1;
const uuid = () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;

const unquote = (v) => (v.startsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v);
/** splits on commas that are outside quotes and brackets */
function split(s) {
  const out = [];
  let depth = 0, quoted = false, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { cur += c; if (c === '\\') cur += s[++i]; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && !depth) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}
const like = (value, pattern) => {
  const re = pattern.replace(/\\(.)|%|[.*+?^${}()|[\]]/g, (m, esc) => (esc !== undefined ? esc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : m === '%' ? '.*' : '\\' + m));
  return value != null && new RegExp(`^${re}$`, 'i').test(String(value));
};
class NoColumn extends Error {}
const known = (table, col) => {
  if (!migrated && NEW[table]?.includes(col)) throw new NoColumn(`column ${table}.${col} does not exist`);
};
function test(table, row, col, expr) {
  known(table, col);
  const not = expr.startsWith('not.');
  if (not) expr = expr.slice(4);
  const op = expr.slice(0, expr.indexOf('.'));
  const raw = expr.slice(op.length + 1);
  const v = row[col] ?? null;
  const hit =
    op === 'eq' ? v !== null && String(v) === unquote(raw)
    : op === 'neq' ? v !== null && String(v) !== unquote(raw)
    : op === 'in' ? v !== null && split(raw.slice(1, -1)).map(unquote).includes(String(v))
    : op === 'ilike' ? like(v, unquote(raw))
    : op === 'is' ? (raw === 'null' ? v === null : String(v) === raw)
    : op === 'gte' ? v !== null && String(v) >= unquote(raw)
    : assert.fail(`operator ${op}`);
  return hit !== not;
}
function logic(table, row, expr, all) {
  const parts = split(expr.slice(1, -1));
  const one = (p) => (p.startsWith('and(') ? logic(table, row, p.slice(3), true) : p.startsWith('or(') ? logic(table, row, p.slice(2), false) : test(table, row, p.slice(0, p.indexOf('.')), p.slice(p.indexOf('.') + 1)));
  return all ? parts.every(one) : parts.some(one);
}
/** the table an embed points to, and how: many-to-one by <name>_id, one-to-many by <parent>_id */
function embed(table, row, spec) {
  const m = /^(\w+)(!inner)?\s*\(([\s\S]*)\)$/.exec(spec);
  const [, rel, , inner] = m;
  const fk = { campaigns: 'campaign_id', leads: 'lead_id', campaign_leads: 'campaign_lead_id' }[rel];
  if (table !== 'leads' && fk in row) {
    const found = (tables[rel] || []).find((r) => r.id === row[fk]);
    return [rel, found ? shape(rel, found, inner) : null];
  }
  const back = { leads: 'lead_id' }[table];
  return [rel, (tables[rel] || []).filter((r) => r[back] === row.id).map((r) => shape(rel, r, inner))];
}
function shape(table, row, select) {
  const out = {};
  for (const col of split((select || '*').replace(/\s+(?=\()/g, '')).map((c) => c.trim()).filter(Boolean)) {
    if (col.includes('(')) { const [k, v] = embed(table, row, col); out[k] = v; }
    else if (col === '*') Object.assign(out, row);
    else { known(table, col); out[col] = row[col] ?? null; }
  }
  return out;
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

global.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? String(input));
  const table = url.pathname.split('/').pop();
  const method = init.method || 'GET';
  const headers = new Headers(init.headers);
  const rows = (tables[table] ||= []);
  try {
    const skip = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
    const matches = (row) => [...url.searchParams].every(([k, v]) => skip.has(k) || (k === 'or' ? logic(table, row, v, false) : k.includes('.') ? true : test(table, row, k, v)));
    const one = headers.get('accept')?.includes('vnd.pgrst.object');
    const answer = (list, status = 200) => {
      const out = list.map((r) => shape(table, r, url.searchParams.get('select')));
      if (!one) return json(out, status);
      return out.length === 1 ? json(out[0], status) : json({ code: 'PGRST116', message: 'no rows', details: `Results contain ${out.length} rows` }, 406);
    };
    if (method === 'POST') {
      const body = JSON.parse(init.body);
      const added = [];
      for (const r of Array.isArray(body) ? body : [body]) {
        for (const k of Object.keys(r)) known(table, k);
        const key = url.searchParams.get('on_conflict')?.split(',');
        const same = key && rows.find((x) => key.every((k) => x[k] === r[k]));
        if (same) { if (headers.get('prefer')?.includes('merge-duplicates')) { Object.assign(same, r); added.push(same); } continue; }
        const row = { id: uuid(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...r };
        rows.push(row); added.push(row); writes.push(['insert', table, row]);
      }
      return answer(added, 201);
    }
    let found = rows.filter(matches);
    if (method === 'PATCH') {
      const patch = JSON.parse(init.body);
      for (const k of Object.keys(patch)) known(table, k);
      for (const r of found) { Object.assign(r, patch); writes.push(['update', table, r]); }
      return answer(found);
    }
    const inner = /campaign_leads!inner/.test(url.searchParams.get('select') || '');
    if (inner) {
      const want = url.searchParams.get('campaign_leads.campaign_id')?.slice(3);
      found = found.filter((d) => (tables.campaign_leads || []).some((c) => c.id === d.campaign_lead_id && c.campaign_id === want));
    }
    for (const o of (url.searchParams.get('order') || '').split(',').filter(Boolean).reverse()) {
      const [col, dir] = o.split('.');
      found = [...found].sort((a, b) => String(a[col] ?? '').localeCompare(String(b[col] ?? '')) * (dir === 'desc' ? -1 : 1));
    }
    const offset = Number(url.searchParams.get('offset') || 0);
    const limit = Number(url.searchParams.get('limit') || 1000);
    found = found.slice(offset, offset + limit);
    if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `0-0/${found.length}` } });
    return answer(found);
  } catch (e) {
    if (e instanceof NoColumn) return json({ code: '42703', message: e.message }, 400);
    throw e;
  }
};

// ---------- sign-in, plan and audit are not what is being tested ----------
const { createClient } = require('@supabase/supabase-js');
const client = createClient(process.env.SUPABASE_URL, 'test-key', { auth: { persistSession: false } });
let plan = true;
mock('lib/email/supabase/admin.ts', { createAdminClient: () => client });
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: client, user: { id: 'u1', email: 'sam@example.com' } }) });
mock('lib/email/workspace.ts', {
  getActiveWorkspace: async () => ({ id: 'ws1' }), handleWorkspaceError: () => null,
  getWorkspaceRole: async () => 'owner', requireWorkspaceRole: async () => ({ authorized: true }),
});
mock('lib/email/billing/quotas.ts', {
  requirePlanFeature: async () => (plan ? null : json({ code: 'FEATURE_NOT_IN_PLAN' }, 403)),
  getWorkspaceEntitlements: async () => ({ features: { sales_crm: plan } }),
});
mock('lib/email/workspace-audit.ts', { recordWorkspaceAuditLog: async () => {} });
mock('lib/email/workspace-users.ts', { resolveWorkspaceUsers: async () => new Map() });
mock('lib/email/suppression.ts', { isEmailSuppressed: async (_a, ws, email) => (tables.global_blocklist || []).some((b) => b.value === email) });
const webhooks = [];
mock('lib/email/supabase-webhooks.ts', { dispatchWebhookEvent: async (_ws, event) => webhooks.push(event) });
mock('lib/email/supabase-reply-sync.ts', { resolveNextCrmStatus: (a, b) => b || a });

const { NextRequest } = require('next/server');
const call = async (route, method, url, { body, params } = {}) => {
  const mod = require(path.join(root, route));
  const req = new NextRequest(`http://localhost${url}`, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
  const res = await mod[method](req, { params: Promise.resolve(params || {}) });
  return { status: res.status, ...(await res.json()) };
};
const deals = (q = '') => call('app/api/email/crm/deals/route.ts', 'GET', `/api/email/crm/deals?include=all${q}`);

const ID = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const BOTH = ID(1), PHONE = ID(2), MAIL = ID(3), OFFICE_A = ID(4), OFFICE_B = ID(5);
function seed() {
  const lead = (id, first, email, phone, company) => ({ id, workspace_id: 'ws1', first_name: first, last_name: 'Test', email, phone, phone_e164: phone, company, created_at: '2026-12-01T00:00:00Z', custom_variables: null });
  const enrol = (id, lead_id, campaign_id, crm_status = 'lead') => ({ id, workspace_id: 'ws1', lead_id, campaign_id, crm_status, status: 'sent', updated_at: '2026-12-02T00:00:00Z' });
  tables = {
    workspaces: [{ id: 'ws1' }],
    leads: [
      lead(BOTH, 'Asha', 'asha@example.com', '+919845000001', 'Acme'),
      lead(PHONE, 'Ravi', null, '+919845000002', 'Birch'),
      lead(MAIL, 'Mina', 'mina@example.com', null, 'Cedar'),
      lead(OFFICE_A, 'Omar', 'omar@example.com', '+918040000000', 'Delta'),
      lead(OFFICE_B, 'Uma', 'uma@example.com', '+918040000000', 'Delta'),
    ],
    campaigns: [
      { id: ID(10), workspace_id: 'ws1', name: 'Mail one', channel: 'email', created_at: '2026-12-01' },
      { id: ID(11), workspace_id: 'ws1', name: 'Chat one', channel: 'whatsapp', created_at: '2026-12-01' },
    ],
    campaign_leads: [enrol(ID(20), BOTH, ID(10)), enrol(ID(21), PHONE, ID(11)), enrol(ID(22), MAIL, ID(10), 'interested')],
    crm_deals: [
      { id: ID(30), workspace_id: 'ws1', lead_id: MAIL, campaign_lead_id: ID(22), thread_key: '<t1@mail>', title: 'Cedar — Mina Test', company: 'Cedar', contact_name: 'Mina Test', contact_email: 'mina@example.com', stage: 'proposal_sent', value_cents: 500000, updated_at: '2026-12-03T00:00:00Z', created_at: '2026-12-03T00:00:00Z' },
    ],
    crm_tasks: [], crm_activities: [], global_blocklist: [], workspace_members: [], email_tracking_events: [], whatsapp_templates: [],
    messages: [
      { id: ID(40), workspace_id: 'ws1', lead_id: BOTH, thread_key: '<t2@mail>', direction: 'outbound', from_email: 'me@ours.test', to_email: 'asha@example.com', subject: 'Hello', body_text: 'first email', received_at: '2026-12-10T09:00:00Z' },
      { id: ID(41), workspace_id: 'ws1', lead_id: BOTH, thread_key: '<t2@mail>', direction: 'inbound', from_email: 'asha@example.com', to_email: 'me@ours.test', subject: 'Re: Hello', body_text: 'email reply', received_at: '2026-12-12T09:00:00Z' },
    ],
    channel_messages: [
      { id: ID(50), workspace_id: 'ws1', channel: 'whatsapp', lead_id: BOTH, contact: '+919845000001', direction: 'outbound', status: 'read', body: 'whatsapp between', sent_at: '2026-12-11T09:00:00Z' },
      { id: ID(51), workspace_id: 'ws1', channel: 'whatsapp', lead_id: null, contact: '+919845000001', direction: 'inbound', status: 'received', body: 'whatsapp last', sent_at: '2026-12-13T09:00:00Z' },
    ],
  };
}

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(['ok', name]); }
  catch (e) { results.push(['FAIL', `${name}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`]); }
};

(async () => {
  const { dealChannel, phoneDigits, matchesContact, contactLabel, dealTitle } = require(path.join(root, 'lib/crm/shared.ts'));
  const { recordReplyInCrm } = require(path.join(root, 'lib/whatsapp/crm.ts'));
  const { dealFromReply } = require(path.join(root, 'lib/crm/auto-deal.ts'));
  const { clientStore, restStore } = require(path.join(root, 'lib/outreach/store.ts'));
  const interested = (leadId, contact, extra = {}) => recordReplyInCrm({ workspaceId: 'ws1', contact, name: null, text: 'yes, interested', leadId, campaignId: ID(11), campaignLeadId: null, sort: { sorted: { group: 'positive', intent: 'interested', confidence: 0.9 } }, ...extra });
  const dealsOf = (leadId) => tables.crm_deals.filter((d) => d.lead_id === leadId);

  await check('names, numbers and channels read correctly', () => {
    assert.equal(phoneDigits('+91 98450-00002'), '919845000002');
    assert.equal(phoneDigits('Acme 2024'), null);
    assert.equal(contactLabel({ phone_e164: '+919845000002' }), '+919845000002');
    assert.equal(dealTitle({ company: 'Birch', first_name: 'Ravi' }), 'Birch — Ravi');
    assert.ok(matchesContact({ phone: '+91 98450 00002' }, '98450 00002'));
    assert.ok(!matchesContact({ email: 'a@b.test' }, '98450'));
    assert.equal(dealChannel({ thread_key: 'x' }), 'email');
    assert.equal(dealChannel({}, { channel: 'whatsapp' }), 'whatsapp');
    assert.equal(dealChannel({ source_channel: 'whatsapp', thread_key: 'x' }), 'whatsapp');
    assert.equal(dealChannel({}), null);
  });

  // ----- before the database script -----
  seed(); migrated = false;
  await check('before the script: opening the CRM changes nothing and existing deals read as before', async () => {
    const before = JSON.stringify(tables);
    writes.length = 0;
    const d = await deals();
    assert.equal(d.status, 200, d.error);
    assert.equal(d.deals.length, 1);
    assert.equal(d.deals[0].stage, 'proposal_sent');
    assert.equal(d.deals[0].value_cents, 500000);
    assert.equal(d.deals[0].channel, 'email');
    assert.equal(writes.length, 0);
    assert.equal(JSON.stringify(tables), before);
  });
  await check('before the script: an interested reply creates no deal', async () => {
    await interested(PHONE, '+919845000002');
    assert.equal(dealsOf(PHONE).length, 0);
  });
  await check('a phone-only contact is found by number, and listed without "null"', async () => {
    const d = await deals(`&search=${encodeURIComponent('98450 00002')}`);
    assert.equal(d.status, 200, d.error);
    assert.deepEqual(d.crm_leads.map((l) => l.id), [PHONE]);
    assert.equal(d.crm_leads[0].phone, '+919845000002');
    assert.deepEqual(d.crm_leads[0].channels, ['whatsapp']);
  });
  await check('search by full name and company', async () => {
    assert.deepEqual((await deals('&search=ravi%20test')).crm_leads.map((l) => l.id), [PHONE]);
    assert.deepEqual((await deals('&search=cedar')).deals.map((x) => x.id), [ID(30)]);
  });
  await check('before the script: a phone deal for a lead works, for a stranger it says what to run', async () => {
    const ok = await call('app/api/email/crm/deals/route.ts', 'POST', '/api/email/crm/deals', { body: { title: 'Birch', contact_phone: '98450 00002' } });
    assert.equal(ok.status, 201, ok.error);
    assert.equal(ok.deal.lead_id, PHONE);
    const no = await call('app/api/email/crm/deals/route.ts', 'POST', '/api/email/crm/deals', { body: { title: 'New', contact_phone: '+91 90000 11111' } });
    assert.equal(no.status, 503);
    assert.match(no.error, /20270124_shared_crm\.sql/);
    const seen = await deals(`&search=${encodeURIComponent('98450 00002')}`);
    assert.equal(seen.deals.length, 1, 'the deal is found by the number on its lead');
    assert.equal(seen.deals[0].contact_phone, '+919845000002');
  });

  // ----- after it -----
  seed(); migrated = true;
  await check('an interested WhatsApp reply creates one deal for a phone-only lead', async () => {
    await interested(PHONE, '+919845000002');
    await interested(PHONE, '+919845000002');
    assert.equal(dealsOf(PHONE).length, 1);
    const d = dealsOf(PHONE)[0];
    assert.deepEqual([d.stage, d.source_channel, d.contact_phone, d.contact_email, d.campaign_lead_id], ['interested', 'whatsapp', '+919845000002', null, ID(21)]);
    assert.equal(tables.crm_activities.filter((a) => a.deal_id === d.id).length, 1);
  });
  await check('an email reply from the same person moves that deal, never makes a second, never moves a later stage back', async () => {
    seed();
    await interested(BOTH, '+919845000001');
    await dealFromReply(clientStore(client), { workspaceId: 'ws1', channel: 'email', status: 'meeting_booked', leadId: BOTH, email: 'asha@example.com', threadKey: '<t2@mail>' });
    assert.equal(dealsOf(BOTH).length, 1);
    assert.equal(dealsOf(BOTH)[0].stage, 'meeting_booked');
    await dealFromReply(clientStore(client), { workspaceId: 'ws1', channel: 'email', status: 'interested', leadId: MAIL, email: 'mina@example.com' });
    assert.equal(dealsOf(MAIL).length, 1);
    assert.equal(dealsOf(MAIL)[0].stage, 'proposal_sent');
  });
  await check('replies that are not interest, strangers and plans without the CRM create nothing', async () => {
    seed();
    const store = restStore;
    for (const status of ['not_interested', 'unsubscribe', 'out_of_office', null]) await dealFromReply(store, { workspaceId: 'ws1', channel: 'whatsapp', status, leadId: PHONE });
    await dealFromReply(store, { workspaceId: 'ws1', channel: 'whatsapp', status: 'interested', phone: '+919000011111' });
    plan = false;
    await dealFromReply(store, { workspaceId: 'ws1', channel: 'whatsapp', status: 'interested', leadId: PHONE });
    plan = true;
    assert.equal(tables.crm_deals.length, 1);
  });
  await check('a shared office number does not hand one person\'s deal to another', async () => {
    seed();
    await dealFromReply(restStore, { workspaceId: 'ws1', channel: 'email', status: 'interested', leadId: OFFICE_A, email: 'omar@example.com' });
    await dealFromReply(restStore, { workspaceId: 'ws1', channel: 'email', status: 'meeting_booked', leadId: OFFICE_B, email: 'uma@example.com' });
    assert.equal(dealsOf(OFFICE_A)[0].stage, 'interested');
    assert.equal(dealsOf(OFFICE_B)[0].stage, 'meeting_booked');
  });
  await check('switched off: nothing new is created, and the switch is saved', async () => {
    seed();
    const off = await call('app/api/email/crm/settings/route.ts', 'PUT', '/api/email/crm/settings', { body: { auto_deals: false } });
    assert.equal(off.status, 200, off.error);
    assert.equal(tables.workspaces[0].crm_auto_deals, false);
    await interested(PHONE, '+919845000002');
    assert.equal(dealsOf(PHONE).length, 0);
    const got = await call('app/api/email/crm/settings/route.ts', 'GET', '/api/email/crm/settings');
    assert.deepEqual([got.auto_deals, got.available, got.can_edit], [false, true, true]);
  });
  await check('a teammate tagging a chat Interested makes the deal', async () => {
    seed();
    tables.whatsapp_chats = [];
    const { setReplyTag } = require(path.join(root, 'lib/whatsapp/reply-tags-save.ts'));
    await setReplyTag({ workspaceId: 'ws1', contact: '+919845000002', tag: 'interested', byEmail: 'sam@example.com' });
    assert.equal(dealsOf(PHONE).length, 1);
    await setReplyTag({ workspaceId: 'ws1', contact: '+919845000002', tag: 'not_interested', byEmail: 'sam@example.com' });
    assert.equal(dealsOf(PHONE)[0].stage, 'interested', 'a deal is never closed by a tag');
  });
  await check('channel filter, channel on each deal and the campaign names', async () => {
    seed();
    await interested(PHONE, '+919845000002');
    const all = await deals();
    assert.deepEqual(all.deals.map((x) => x.channel).sort(), ['email', 'whatsapp']);
    assert.deepEqual((await deals('&channel=whatsapp')).deals.map((x) => x.lead_id), [PHONE]);
    assert.deepEqual((await deals('&channel=email')).deals.map((x) => x.lead_id), [MAIL]);
    assert.equal((await deals('&channel=none')).deals.length, 0);
    assert.ok(all.campaign_options.some((c) => c.name === 'Chat one (WhatsApp)'));
  });
  await check('"Bring in interested leads" and "Create Deals" work for a phone-only lead', async () => {
    seed();
    tables.campaign_leads[1].crm_status = 'interested';
    const imported = await call('app/api/email/crm/deals/route.ts', 'POST', '/api/email/crm/deals', { body: { action: 'import_qualified_leads' } });
    assert.equal(imported.status, 200, imported.error);
    const d = dealsOf(PHONE)[0];
    assert.deepEqual([d.title, d.contact_email, d.contact_phone, d.source_channel], ['Birch — Ravi Test', null, '+919845000002', 'whatsapp']);
    assert.equal(dealsOf(MAIL).length, 1, 'no second deal for someone who has one');
    seed();
    const made = await call('app/api/email/crm/leads/bulk/route.ts', 'POST', '/api/email/crm/leads/bulk', { body: { action: 'create_deals', leadIds: [PHONE] } });
    assert.equal(made.created, 1, made.error);
    assert.equal(dealsOf(PHONE)[0].contact_email, null);
    assert.equal(dealsOf(PHONE)[0].source_channel, 'whatsapp');
  });
  await check('one timeline per person: email and WhatsApp in date order, chat and thread links', async () => {
    seed();
    const c = await call('app/api/email/crm/leads/[leadId]/route.ts', 'GET', `/api/email/crm/leads/${BOTH}`, { params: { leadId: BOTH } });
    assert.equal(c.status, 200, c.error);
    assert.deepEqual(c.timeline.filter((t) => ['email', 'whatsapp'].includes(t.channel)).map((t) => t.body), ['whatsapp last', 'email reply', 'whatsapp between', 'first email']);
    assert.equal(c.contact.whatsapp_contact, '+919845000001');
    assert.equal(c.contact.thread_key, '<t2@mail>');
  });
  await check('a phone-only contact opens, without picking up other people\'s mail or deals', async () => {
    seed();
    const c = await call('app/api/email/crm/leads/[leadId]/route.ts', 'GET', `/api/email/crm/leads/${PHONE}`, { params: { leadId: PHONE } });
    assert.equal(c.status, 200, c.error);
    assert.equal(c.contact.display_name, 'Ravi Test');
    assert.equal(c.timeline.filter((t) => t.channel === 'email').length, 0);
    assert.equal(c.deals.length, 0);
  });
  await check('a deal shows both channels and where to open them', async () => {
    seed();
    await interested(BOTH, '+919845000001');
    const id = dealsOf(BOTH)[0].id;
    const d = await call('app/api/email/crm/deals/[id]/route.ts', 'GET', `/api/email/crm/deals/${id}`, { params: { id } });
    assert.equal(d.status, 200, d.error);
    assert.equal(d.messages.length, 2);
    assert.equal(d.whatsapp.length, 2);
    assert.equal(d.whatsapp_contact, '+919845000001');
    assert.equal(d.email_thread_key, '<t2@mail>');
    assert.equal(d.deal.channel, 'whatsapp');
  });
  await check('"Add to Blocklist" blocks the email and the WhatsApp number', async () => {
    seed();
    const r = await call('app/api/email/crm/leads/bulk/route.ts', 'POST', '/api/email/crm/leads/bulk', { body: { action: 'add_to_blocklist', leadIds: [BOTH, PHONE] } });
    assert.equal(r.blocked, 2, r.error);
    assert.deepEqual(tables.global_blocklist.map((b) => `${b.type}:${b.value}`).sort(), ['email:asha@example.com', 'phone:+919845000001', 'phone:+919845000002']);
  });

  for (const [s, n] of results) console.log(`${s === 'ok' ? '  ok ' : '  FAIL'} ${n}`);
  const failed = results.filter(([s]) => s !== 'ok').length;
  console.log(`${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
