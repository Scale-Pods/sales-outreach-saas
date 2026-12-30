/**
 * One Outreach from setup to stop, with made-up data and no network: create both campaigns, start,
 * a reply on WhatsApp stops the email, pause, add leads, delete rules. Nothing is sent.
 * Run: node -r tsx/cjs scripts/test_outreach_flow.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

process.env.SUPABASE_URL = 'https://fake.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
process.env.APP_PUBLIC_URL = 'https://sales.example.com';
process.env.UNSUBSCRIBE_TOKEN_SECRET = 'x'.repeat(40);

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

const WS = '00000000-0000-4000-8000-00000000000a';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [L1, L2, L3, L4, INBOX] = [id(1), id(2), id(3), id(4), id(50)];
const lead = (leadId, email, phone) => ({ id: leadId, workspace_id: WS, email, phone_e164: phone, first_name: 'Test', last_name: leadId.slice(-1), custom_fields: {} });

const supa = createFakeSupabase({
  leads: [
    lead(L1, 'one@example.com', '919000000001'),
    lead(L2, 'two@example.com', null),
    lead(L3, null, '919000000003'),
    lead(L4, 'four@example.com', '919000000004'),
  ],
  global_blocklist: [{ id: 'b1', workspace_id: WS, type: 'phone', value: '919000000003', reason: 'opted_out', resubscribed_at: null }],
  email_accounts: [{ id: INBOX, workspace_id: WS, email: 'me@example.com', is_active: true, connection_status: 'connected', status: 'active' }],
  workspace_settings: [{ workspace_id: WS, key: 'whatsapp.sending', value: { protectRating: true } }],
  whatsapp_templates: [{ id: 't1', workspace_id: WS, connection_id: null, name: 'sales_hello', language: 'en', status: 'APPROVED', category: 'MARKETING', body_text: 'Hello there', components: [{ type: 'BODY', text: 'Hello there' }] }],
});
mock('lib/email/supabase/admin.ts', { createAdminClient: () => supa });

/* the same tables, spoken to the way the REST helper speaks */
global.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (url.host !== 'fake.supabase.co') return new Response('{}', { status: 404 });
  const table = url.pathname.replace('/rest/v1/', '');
  const method = (init.method || 'GET').toUpperCase();
  const prefer = String(init.headers?.Prefer || '');
  let q = supa.from(table);
  const val = (v) => (v === 'null' ? null : v === 'true' ? true : v === 'false' ? false : v.replace(/^"|"$/g, ''));
  const list = (v) => v.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, ''));
  if (method === 'POST') {
    const body = JSON.parse(init.body);
    const rows = (Array.isArray(body) ? body : [body]).map((r, i) => ({ id: r.id || crypto.randomUUID(), ...r }));
    const conflict = url.searchParams.get('on_conflict');
    q = conflict ? q.upsert(rows, { onConflict: conflict, ignoreDuplicates: prefer.includes('ignore-duplicates') }) : q.insert(rows);
  } else if (method === 'PATCH') q = q.update(JSON.parse(init.body));
  else if (method === 'DELETE') q = q.delete();
  else q = q.select(url.searchParams.get('select') || '*', method === 'HEAD' ? { count: 'exact', head: true } : {});
  let offset = 0;
  let limit = null;
  for (const [k, raw] of url.searchParams) {
    if (k === 'select' || k === 'on_conflict') continue;
    if (k === 'limit') { limit = Number(raw); continue; }
    if (k === 'offset') { offset = Number(raw); continue; }
    if (k === 'order') { for (const part of raw.split(',')) { const [c, dir] = part.split('.'); q = q.order(c, { ascending: dir !== 'desc' }); } continue; }
    if (k === 'or') { q = q.or(raw.slice(1, -1)); continue; }
    const [op, ...rest] = raw.split('.');
    const v = rest.join('.');
    if (op === 'in') q = q.in(k, list(v));
    else if (op === 'not') q = q.not(k, v.split('.')[0], v.split('.').slice(1).join('.'));
    else if (op === 'is') q = q.is(k, val(v));
    else q = q[op](k, val(v));
  }
  if (limit !== null) q = offset ? q.range(offset, offset + limit - 1) : q.limit(limit);
  const out = await q;
  if (out.error) return new Response(JSON.stringify(out.error), { status: 400 });
  if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `0-0/${out.count}` } });
  return new Response(JSON.stringify(out.data ?? []), { status: 200 });
};

const outreach = require(path.join(root, 'lib/outreach/outreach.ts'));
const { mayContact, recordContactEvent } = require(path.join(root, 'lib/outreach/contact.ts'));
const { restStore } = require(path.join(root, 'lib/outreach/store.ts'));

const rows = (t) => supa.tables[t] || [];
const who = { workspaceId: WS, userId: id(99) };
const draft = (name, leadIds) => ({
  name,
  lead_ids: leadIds,
  timezone: 'Asia/Kolkata',
  send_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
  send_window_start: '10:00',
  send_window_end: '18:00',
  email: { account_ids: [INBOX], steps: [{ day: 1, subject: 'Hello', body: 'Hi {{first_name}},\n\nA <note> for you.' }, { day: 4, subject: '', body: 'Following up.' }] },
  whatsapp: { connection_id: null, steps: [{ day: 3, template: 'sales_hello', language: 'en', params: [] }] },
  rules: { daily_limit: 1, whatsapp_if_email_unopened: false },
});

let passed = 0;
const check = async (name, run) => { await run(); passed++; console.log('ok', name); };

(async () => {
  let created, emailC, waC;
  const enrolled = (c, leadId) => rows('campaign_leads').find((r) => r.campaign_id === c.id && r.lead_id === leadId);

  await check('days must go forward, and typed text is escaped', () => {
    assert.throws(() => outreach.waits([1, 1]), /later day/);
    assert.deepStrictEqual(outreach.waits([1, 4, 6]), [0, 3, 2]);
    assert.strictEqual(outreach.textToHtml('a <b>\nc\n\nd'), '<p>a &lt;b&gt;<br/>c</p>\n<p>d</p>');
  });

  await check('create: one draft campaign per channel, blocked and addressless leads left out', async () => {
    created = await outreach.createOutreach(who, draft('Test', [L1, L2, L3]));
    const mine = rows('campaigns').filter((c) => c.outreach_id === created.outreach.id);
    emailC = mine.find((c) => c.channel === 'email');
    waC = mine.find((c) => c.channel === 'whatsapp');
    assert.ok(emailC && waC);
    assert.strictEqual(emailC.status, 'draft');
    assert.deepStrictEqual(rows('campaign_leads').filter((r) => r.campaign_id === emailC.id).map((r) => r.lead_id).sort(), [L1, L2]);
    assert.deepStrictEqual(rows('campaign_leads').filter((r) => r.campaign_id === waC.id).map((r) => r.lead_id), [L1]);
    assert.strictEqual(rows('outreach_leads').length, 3);
    assert.strictEqual(rows('campaign_steps').filter((s) => s.campaign_id === emailC.id)[1].delay_days, 3);
  });

  await check('start: both run, and WhatsApp waits for its day', async () => {
    const out = await outreach.startOutreach(who, created.outreach.id);
    assert.strictEqual(out.ok, true);
    assert.strictEqual(emailC && rows('campaigns').find((c) => c.id === emailC.id).status, 'active');
    assert.strictEqual(rows('campaigns').find((c) => c.id === waC.id).status, 'active');
    // Day 3 must fall on the exact IST calendar date 2 days after today (non-flaky at any hour)
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
    const expectedDay = fmt.format(new Date(Date.now() + 2 * 86_400_000));
    const scheduledDay = fmt.format(new Date(enrolled(waC, L1).next_send_at));
    assert.strictEqual(scheduledDay, expectedDay, `Expected WA Day 3 on ${expectedDay} IST, got ${scheduledDay}`);
  });

  await check('a WhatsApp reply stops the email for that person only', async () => {
    await recordContactEvent(restStore, { workspaceId: WS, channel: 'whatsapp', kind: 'reply', leadId: L1, phone: '919000000001', campaignLeadId: enrolled(waC, L1).id, key: 'wamid.1' });
    assert.strictEqual(enrolled(emailC, L1).status, 'replied');
    assert.strictEqual(enrolled(emailC, L2).status, 'pending');
  });

  await check('the table and the list show it', async () => {
    const detail = await outreach.outreachDetail(WS, created.outreach.id);
    assert.strictEqual(detail.total, 3);
    assert.strictEqual(detail.leads.find((l) => l.id === L1).channels.email.status, 'replied');
    assert.strictEqual(detail.leads.find((l) => l.id === L3).channels.whatsapp, null);
    const [row] = await outreach.listOutreaches(WS);
    assert.strictEqual(row.leads, 3);
  });

  await check('one channel can be paused and resumed on its own', async () => {
    await outreach.pauseOutreach(who, created.outreach.id, 'whatsapp');
    assert.strictEqual(rows('campaigns').find((c) => c.id === waC.id).status, 'paused');
    assert.strictEqual(rows('campaigns').find((c) => c.id === emailC.id).status, 'active');
    await outreach.startOutreach(who, created.outreach.id, 'whatsapp');
    assert.strictEqual(rows('campaigns').find((c) => c.id === waC.id).status, 'active');
  });

  await check('pause stops every channel', async () => {
    await outreach.pauseOutreach(who, created.outreach.id);
    assert.ok(rows('campaigns').filter((c) => c.outreach_id === created.outreach.id).every((c) => c.status === 'paused'));
    const may = await mayContact(restStore, { workspaceId: WS, channel: 'email', leadId: L2, email: 'two@example.com', outreachId: created.outreach.id });
    assert.strictEqual(may.reason, 'paused');
  });

  await check('one lead can be paused, and leads can be added later', async () => {
    const added = await outreach.addLeads(who, created.outreach.id, [L4, 'ffffffff-ffff-4fff-8fff-ffffffffffff']);
    assert.strictEqual(added.added.length, 2);
    assert.ok(enrolled(emailC, L4) && enrolled(waC, L4));
    await outreach.setLeadPaused(who, created.outreach.id, L4, true);
    await outreach.startOutreach(who, created.outreach.id);
    const may = await mayContact(restStore, { workspaceId: WS, channel: 'whatsapp', leadId: L4, phone: '919000000004', outreachId: created.outreach.id });
    assert.strictEqual(may.reason, 'paused');
  });

  await check('a started outreach cannot be deleted, a draft can', async () => {
    await assert.rejects(outreach.deleteOutreach(who, created.outreach.id), /hasn't started/);
    const other = await outreach.createOutreach(who, draft('Draft only', [L1]));
    await outreach.deleteOutreach(who, other.outreach.id);
    assert.ok(!rows('outreaches').some((o) => o.id === other.outreach.id));
    assert.ok(!rows('campaigns').some((c) => c.outreach_id === other.outreach.id));
  });

  await check('another workspace cannot read it, and nothing was sent', async () => {
    await assert.rejects(outreach.outreachDetail(id(77), created.outreach.id), /isn't in this workspace/);
    assert.strictEqual(rows('channel_messages').length, 0);
    assert.strictEqual(rows('messages').length, 0);
  });

  console.log(`\n${passed} outreach flow checks passed`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
