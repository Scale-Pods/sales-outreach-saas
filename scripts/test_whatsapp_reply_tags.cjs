/**
 * Reply tags on WhatsApp chats, with made-up data: the tag rules, then the real Conversations route and the
 * tag-saving code against an in-memory database. No model, no Meta, nothing sent.
 * Run: npx tsx scripts/test_whatsapp_reply_tags.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');

process.env.SUPABASE_URL = 'https://fake.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const webhooks = [];
mock('lib/platform/api.ts', { HttpError, handle: (fn) => fn, requireRealWorkspace: async () => ({}) });
mock('lib/whatsapp/auth.ts', { requireWhatsAppAccess: async () => ({ workspaceId: 'ws1', userId: 'u1', email: 'sam@example.com' }) });
mock('lib/whatsapp/defer.ts', { defer: (task) => void task() });
mock('lib/email/supabase-webhooks.ts', { dispatchWebhookEvent: async (ws, event, data) => webhooks.push({ event, data }) });
mock('lib/email/supabase-reply-sync.ts', { resolveNextCrmStatus: (a, b) => b || a });
mock('lib/email/workspace-users.ts', { resolveWorkspaceUsers: async () => new Map() });
mock('lib/email/ai-model-router.ts', { runRoutedAgentTurn: async () => { throw new Error('no model in this test'); } });
mock('lib/whatsapp/ai-limits.ts', { aiLimits: () => ({ waitSeconds: 0 }), refusalOf: () => null, takeAiTurn: async () => ({ ok: true }) });

let tables;
/** true: 20270122 hasn't run, so whatsapp_chats has no reply_tag fields */
let oldDatabase = false;
const dec = (x) => decodeURIComponent(x.replace(/^"|"$/g, ''));
const get = (row, col) => col.startsWith('meta->>') ? row.meta?.[col.slice(7)] : col.startsWith('meta->') ? row.meta?.[col.slice(6)] : row[col];
function rest(url, init) {
  const u = new URL(url);
  const name = u.pathname.split('/').pop();
  // the chat list's own table: as before its database script, so the list is read from the messages
  if (name === 'whatsapp_chat_summaries' && !tables[name]) return new Response(JSON.stringify({ code: 'PGRST205', message: 'no such table' }), { status: 404 });
  const rows = (tables[name] ||= []);
  const method = init?.method || 'GET';
  const body = init?.body ? JSON.parse(init.body) : null;
  if (name === 'whatsapp_chats' && oldDatabase && (u.search.includes('reply_tag') || (body && 'reply_tag' in [].concat(body)[0]))) {
    return new Response(JSON.stringify({ code: method === 'GET' ? '42703' : 'PGRST204', message: 'column reply_tag does not exist' }), { status: 400 });
  }
  const filters = [...u.searchParams].filter(([k]) => !['select', 'order', 'limit', 'on_conflict', 'or'].includes(k));
  const match = (r) => filters.every(([k, v]) => {
    const val = get(r, k);
    if (v.startsWith('eq.')) return String(val) === v.slice(3);
    if (v.startsWith('neq.')) return String(val) !== v.slice(4);
    if (v.startsWith('in.(')) return v.slice(4, -1).split(',').map(dec).includes(String(val));
    if (v === 'is.null') return val === null || val === undefined;
    if (v === 'not.is.null') return val !== null && val !== undefined;
    if (v.startsWith('gt.')) return Number(val) > Number(v.slice(3));
    if (v.startsWith('gte.')) return String(val) >= v.slice(4);
    if (v.startsWith('lte.')) return String(val) <= v.slice(4);
    return true;
  });
  let out;
  if (method === 'POST') {
    const keys = u.searchParams.get('on_conflict')?.split(',');
    out = [].concat(body).map((b) => {
      const old = keys && rows.find((r) => keys.every((k) => r[k] === b[k]));
      if (old) return Object.assign(old, b);
      const row = { id: `${name}-${rows.length + 1}`, ...b };
      rows.push(row);
      return row;
    });
  } else if (method === 'PATCH') {
    out = rows.filter(match).map((r) => Object.assign(r, body));
  } else {
    out = rows.filter(match);
    const order = u.searchParams.get('order');
    if (order) {
      const [col, dir] = order.split(',')[0].split('.');
      out = [...out].sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (dir === 'desc' ? -1 : 1));
    }
    const select = u.searchParams.get('select') || '';
    out = out.slice(0, Number(u.searchParams.get('limit') || 10000)).map((r) => (select.includes('reply:meta->reply') ? { ...r, reply: r.meta?.reply ?? null } : { ...r }));
  }
  return new Response(JSON.stringify(out), { status: 200, headers: { 'content-range': `0-0/${out.length}` } });
}
global.fetch = async (url, init) => rest(String(url), init);

const tags = require('../lib/whatsapp/reply-tags.ts');
const data = require('../lib/whatsapp/reply-tags-save.ts');
const { GET } = require('../app/api/whatsapp/conversations/route.ts');

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok', name); };

const at = (min) => new Date(Date.UTC(2026, 11, 28, 10, min)).toISOString();
const r = (group, min, intent) => ({ group, at: at(min), intent });
const tagOf = (replies, extra = {}) => tags.chatTag({ replies, ...extra }).tag;

const list = () => GET(new Request('https://app.test/api/whatsapp/conversations'));
const open = (c) => GET(new Request(`https://app.test/api/whatsapp/conversations?contact=${encodeURIComponent(c)}`));
const phone = (i) => `+120255501${String(i).padStart(2, '0')}`;
const save = (i, tag) => data.setReplyTag({ workspaceId: 'ws1', contact: phone(i), tag, byEmail: 'sam@example.com' });

/** one chat per [group, intent, crm status] */
function seed(chats) {
  tables = { channel_messages: [], whatsapp_chats: [], global_blocklist: [], campaign_leads: [], leads: [], crm_deals: [] };
  webhooks.length = 0;
  chats.forEach((replies, n) => {
    const i = n + 1;
    const base = { workspace_id: 'ws1', channel: 'whatsapp', contact: phone(i), lead_id: `lead${i}`, campaign_lead_id: `cl${i}` };
    tables.channel_messages.push({ ...base, id: `out${i}`, direction: 'outbound', status: 'read', body: 'Hi', sent_at: at(0), meta: {} });
    replies.forEach(([group, intent, body = 'words', model = 'test'], k) =>
      tables.channel_messages.push({ ...base, id: `in${i}-${k}`, direction: 'inbound', status: 'received', body, sent_at: at(1 + k), meta: group ? { reply: { group, intent, model } } : {} }));
    tables.campaign_leads.push({ id: `cl${i}`, workspace_id: 'ws1', campaign_id: 'c1', lead_id: `lead${i}`, crm_status: 'lead' });
    tables.crm_deals.push({ id: `d${i}`, workspace_id: 'ws1', lead_id: `lead${i}`, stage: 'lead' });
  });
}
const crm = (i) => tables.campaign_leads.find((x) => x.id === `cl${i}`).crm_status;

(async () => {
  await test('each kind of reply gets its tag', () => {
    const want = { booking: 'interested', positive: 'interested', question: 'question', objection: 'objection', not_interested: 'not_interested', wrong_person: 'wrong_person', opted_out: 'unsubscribe', ooo: 'out_of_office', auto: 'automated', other: 'other' };
    for (const [group, tag] of Object.entries(want)) assert.equal(tagOf([r(group, 1)]), tag, group);
    assert.equal(tagOf([r('booking', 1, 'meeting_booked')]), 'meeting_booked');
    assert.equal(tagOf([]), null);
  });
  await test('away, automated and "ok" do not undo Interested; an opt-out always counts', () => {
    assert.equal(tagOf([r('positive', 1), r('ooo', 2), r('auto', 3), r('other', 4)]), 'interested');
    assert.equal(tagOf([r('opted_out', 1), r('positive', 2)]), 'unsubscribe');
    assert.equal(tagOf([r('positive', 1), r('not_interested', 2)]), 'not_interested');
    assert.equal(tagOf([r('not_interested', 2), r('positive', 1)]), 'not_interested', 'order of the rows does not matter');
  });
  await test("a teammate's tag holds until they write something that means something", () => {
    const manual = { tag: 'not_interested', at: at(5) };
    assert.deepEqual(tags.chatTag({ replies: [r('positive', 1)], manual }), { tag: 'not_interested', by: 'team' });
    assert.deepEqual(tags.chatTag({ replies: [r('positive', 1), r('ooo', 6), r('other', 7)], manual }), { tag: 'not_interested', by: 'team' });
    assert.deepEqual(tags.chatTag({ replies: [r('positive', 1), r('question', 6)], manual }), { tag: 'question', by: 'replies' });
    assert.deepEqual(tags.chatTag({ replies: [r('opted_out', 1), r('positive', 6)], manual }), { tag: 'interested', by: 'replies' });
    assert.deepEqual(tags.chatTag({ replies: [r('positive', 1)], manual, optedOut: true }), { tag: 'unsubscribe', by: 'opt_out' });
  });
  await test('CRM status after a change', () => {
    const next = tags.crmStatusAfterTag;
    assert.equal(next('lead', null, 'interested'), 'interested');
    assert.equal(next('interested', 'interested', 'not_interested'), 'not_interested');
    assert.equal(next('not_interested', 'not_interested', 'interested'), 'interested');
    assert.equal(next('interested', 'interested', 'other'), 'lead');
    assert.equal(next('interested', 'interested', 'question'), null);
    assert.equal(next('not_interested', 'not_interested', 'question'), 'lead');
    assert.equal(next('interested', 'question', 'other'), null, 'set by someone else: left alone');
    assert.equal(next('won', 'interested', 'not_interested'), null);
    assert.equal(next('meeting_completed', 'interested', 'other'), null);
  });
  await test('the list and the open chat show the tag, before the new database script too', async () => {
    seed([[['positive', 'interested']], [['auto', 'out_of_office', 'I am out of the office until Monday.', 'keyword']], [[null]], []]);
    for (oldDatabase of [false, true]) {
      const { conversations } = await list();
      const by = Object.fromEntries(conversations.map((c) => [c.contact, c.tag]));
      assert.deepEqual(by, { [phone(1)]: 'interested', [phone(2)]: 'out_of_office', [phone(3)]: null, [phone(4)]: null });
      const chat = await open(phone(1));
      assert.deepEqual(chat.reply_tag, { tag: 'interested', by: 'replies', ready: !oldDatabase });
    }
    await assert.rejects(save(1, 'not_interested'), (e) => e.status === 503 && /20270122/.test(e.message));
    assert.equal(crm(1), 'lead');
    oldDatabase = false;
  });
  await test('changing a tag saves it and moves the CRM status', async () => {
    seed([[['positive', 'interested']]]);
    let res = await save(1, 'interested');
    assert.equal(res.crm_status, 'interested');
    assert.equal(tables.crm_deals[0].stage, 'interested');
    res = await save(1, 'not_interested');
    assert.deepEqual([res.tag, res.by, res.crm_status, res.in_crm], ['not_interested', 'team', 'not_interested', true]);
    assert.equal(crm(1), 'not_interested');
    assert.equal(tables.crm_deals[0].stage, 'interested', 'a deal is never moved back');
    assert.equal((await list()).conversations[0].tag, 'not_interested');
    assert.deepEqual(webhooks.map((w) => [w.event, w.data.crm_status]), [['lead.status_changed', 'interested'], ['lead.status_changed', 'not_interested']]);
    res = await save(1, null);
    assert.deepEqual([res.tag, res.by, res.crm_status], ['interested', 'replies', 'interested']);
    assert.equal(tables.whatsapp_chats[0].reply_tag, null);
  });
  await test('an opted-out number stays Unsubscribe', async () => {
    seed([[['positive', 'interested']]]);
    tables.global_blocklist.push({ workspace_id: 'ws1', type: 'phone', value: phone(1), resubscribed_at: null });
    assert.equal((await list()).conversations[0].tag, 'unsubscribe');
    await assert.rejects(save(1, 'interested'), (e) => e.status === 409);
    assert.equal(crm(1), 'lead');
  });
  await test('a chat in no campaign is tagged without touching the CRM', async () => {
    seed([[['positive', 'interested']]]);
    tables.campaign_leads = [];
    const res = await save(1, 'wrong_person');
    assert.deepEqual([res.tag, res.in_crm, res.crm_status], ['wrong_person', false, null]);
  });
  console.log(`\n${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
