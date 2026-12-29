/**
 * The WhatsApp chat list, with made-up data: the real Conversations route against an in-memory database,
 * before and after the chat list's database script. No model, no Meta, nothing sent.
 * Run: npx tsx scripts/test_whatsapp_chat_list.cjs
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
mock('lib/platform/api.ts', { HttpError, handle: (fn) => fn, requireRealWorkspace: async () => ({}) });
mock('lib/whatsapp/auth.ts', { requireWhatsAppAccess: async () => ({ workspaceId: 'ws1', userId: 'u1', email: 'sam@example.com' }) });
mock('lib/email/workspace-users.ts', { resolveWorkspaceUsers: async () => new Map() });
mock('lib/whatsapp/ai-reply.ts', { aiMode: async () => 'off' });

const { summarize, readFilters, writeFilters, NO_FILTERS } = require('../lib/whatsapp/chat-list.ts');

const now = Date.now();
const hoursAgo = (h) => new Date(now - h * 3600_000).toISOString();
const phone = (i) => `+1303555${String(i).padStart(4, '0')}`;

let tables;
/** false: 20270123 hasn't run, so there is no summary table */
let summaryTable = false;
let requests = [];

function rest(url) {
  const u = new URL(url);
  const name = u.pathname.split('/').pop();
  requests.push(name);
  if (name === 'whatsapp_chat_summaries') {
    if (!summaryTable) return new Response(JSON.stringify({ code: 'PGRST205', message: 'no such table' }), { status: 404 });
    tables[name] = summarize([...tables.channel_messages].sort(newestFirst)).map((s) => ({ ...s, workspace_id: 'ws1' }));
  }
  const rows = tables[name] || [];
  const get = (r, k) => (k.startsWith('meta->') ? r.meta?.[k.replace(/^meta->>?/, '')] : r[k]);
  const filters = [...u.searchParams].filter(([k]) => !['select', 'order', 'limit', 'offset'].includes(k));
  const like = (pattern, flags) => new RegExp(`^${pattern.replace(/\\(.)|([*])|([.+?^${}()|[\]])/g, (m, lit, star, special) => (lit ? lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : star ? '[\\s\\S]*' : `\\${special}`))}$`, flags);
  let out = rows.filter((r) => filters.every(([k, v]) => {
    const val = get(r, k);
    if (v.startsWith('eq.')) return String(val) === v.slice(3);
    if (v.startsWith('in.(')) return v.slice(4, -1).split(',').map((x) => decodeURIComponent(x.replace(/^"|"$/g, ''))).includes(String(val));
    if (v === 'is.null') return val === null || val === undefined;
    if (v === 'not.is.null') return val !== null && val !== undefined;
    if (v.startsWith('ilike.')) return like(v.slice(6), 'i').test(String(val ?? ''));
    if (v.startsWith('like.')) return like(v.slice(5), '').test(String(val ?? ''));
    if (v.startsWith('gt.')) return Number(val) > Number(v.slice(3));
    throw new Error(`filter not faked: ${k}=${v}`);
  }));
  const order = u.searchParams.get('order');
  if (order) {
    const cols = order.split(',').map((o) => o.split('.'));
    out = [...out].sort((a, b) => cols.reduce((n, [c, dir]) => n || String(a[c]).localeCompare(String(b[c])) * (dir === 'desc' ? -1 : 1), 0));
  }
  const offset = Number(u.searchParams.get('offset') || 0);
  // as Supabase does, never more than 1,000 rows at once
  out = out.slice(offset, offset + Math.min(Number(u.searchParams.get('limit') || 1000), 1000));
  const reply = (u.searchParams.get('select') || '').includes('reply:meta->reply');
  return new Response(JSON.stringify(out.map((r) => (reply ? { ...r, reply: r.meta?.reply ?? null } : r))), { status: 200, headers: { 'content-range': `0-0/${out.length}` } });
}
const newestFirst = (a, b) => b.sent_at.localeCompare(a.sent_at) || String(b.id).localeCompare(String(a.id));
global.fetch = async (url) => rest(String(url));

const { GET } = require('../app/api/whatsapp/conversations/route.ts');
const list = (params = {}) => GET(new Request(`https://app.test/api/whatsapp/conversations?${new URLSearchParams(params)}`));
const names = async (params) => (await list(params)).conversations.map((c) => c.name);

function msg(i, direction, hours, body, extra = {}) {
  return { id: `${i}-${direction}-${hours}`, workspace_id: 'ws1', channel: 'whatsapp', contact: phone(i), contact_name: null, lead_id: null, connection_id: 'n1', campaign_id: null, direction, status: direction === 'inbound' ? 'received' : 'read', body, sent_at: hoursAgo(hours), meta: {}, ...extra };
}
const says = (group) => ({ meta: { reply: { group, intent: group, model: 'test' } } });

function seed() {
  tables = {
    channel_messages: [
      // Asha: said yes 2 hours ago, waiting; also wrote before that
      msg(1, 'outbound', 30, 'Hi Asha', { contact_name: 'asha k', campaign_id: 'c1' }),
      msg(1, 'inbound', 5, 'Yes, send me the pricing', says('positive')),
      msg(1, 'inbound', 2, 'Are you there?'),
      // Ben: not interested, answered by us, window closed
      msg(2, 'outbound', 80, 'Hi Ben', { contact_name: 'Ben', campaign_id: 'c2' }),
      msg(2, 'inbound', 70, 'Not for us, 100% sure', says('not_interested')),
      msg(2, 'outbound', 69, 'Understood', { connection_id: 'n2' }),
      // Chen: waiting 20 hours with a question, window closes soonest
      msg(3, 'outbound', 40, '[template sales_intro] Chen | Acme', { contact_name: 'Chen' }),
      msg(3, 'inbound', 20, 'Does it work with our CRM?', says('question')),
      // no name, never answered us
      msg(4, 'outbound', 1, 'Hello there'),
    ],
    leads: [
      { workspace_id: 'ws1', phone_e164: phone(1), first_name: 'Asha', last_name: 'Kumar', company: 'Northwind Cooling', email: 'asha@northwind.example', job_title: 'Owner' },
      { workspace_id: 'ws1', phone_e164: phone(3), first_name: 'Chen', last_name: 'Li', company: 'Bluefin', email: 'chen_li@bluefin.example', job_title: null },
    ],
    whatsapp_templates: [{ workspace_id: 'ws1', name: 'sales_intro', body_text: 'Hi {{1}}, we help {{2}} book more cooling jobs.' }],
    whatsapp_connections: [{ workspace_id: 'ws1', id: 'n1', display_phone_number: '+1 111', phone_number_id: '1' }, { workspace_id: 'ws1', id: 'n2', display_phone_number: '+1 222', phone_number_id: '2' }],
    whatsapp_chats: [{ workspace_id: 'ws1', contact: phone(2), assigned_to: 'u1', assigned_email: 'sam@example.com', labels: ['Hot lead'] }],
    whatsapp_ai_drafts: [{ workspace_id: 'ws1', contact: phone(3), status: 'pending' }],
    campaigns: [{ workspace_id: 'ws1', id: 'c1', name: 'Spring', status: 'active', channel: 'whatsapp' }, { workspace_id: 'ws1', id: 'c2', name: 'Autumn', status: 'draft', channel: 'whatsapp' }],
    campaign_leads: [], global_blocklist: [], contact_holds: [], whatsapp_opt_ins: [], whatsapp_notes: [], whatsapp_links: [],
  };
}

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok', name); };
const [ASHA, BEN, CHEN, NONE] = ['Asha Kumar', 'Ben', 'Chen Li', null];

(async () => {
  await test('the address keeps search, filters and sorting, and nothing when untouched', () => {
    assert.equal(writeFilters(NO_FILTERS).toString(), '');
    const f = { ...NO_FILTERS, q: 'a b', view: 'waiting', tag: 'question', campaign: 'c1', sort: 'name' };
    assert.deepStrictEqual(readFilters(writeFilters(f)), f);
    assert.equal(readFilters(new URLSearchParams('view=nonsense&sort=x&tag=y')).view, 'all');
    assert.equal(writeFilters(NO_FILTERS, new URLSearchParams('contact=%2B1&q=old')).toString(), 'contact=%2B1');
  });

  for (summaryTable of [false, true]) {
    const mode = summaryTable ? 'with the database script' : 'before the database script';
    seed();
    await test(`rows, ${mode}`, async () => {
      const d = await list();
      assert.deepStrictEqual(d.conversations.map((c) => c.name), [NONE, ASHA, CHEN, BEN]);
      assert.deepStrictEqual(d.counts.views, { all: 4, waiting: 2, interested: 1 });
      const asha = d.conversations[1];
      assert.deepStrictEqual([asha.unanswered, asha.tag, asha.window_open, asha.number], [2, 'interested', true, '+1 111']);
      assert.equal(d.conversations[2].last_body, 'Does it work with our CRM?');
      assert.deepStrictEqual(d.options.campaigns.map((c) => c.name), ['Autumn', 'Spring']);
      assert.equal(d.partial, false);
    });
    await test(`search finds number, lead, company, e-mail, message and template wording, ${mode}`, async () => {
      assert.deepStrictEqual(await names({ q: '303 555 0002' }), [BEN]);
      assert.deepStrictEqual(await names({ q: '(303) 555-0002' }), [BEN]);
      assert.deepStrictEqual(await names({ q: 'asha kumar' }), [ASHA]);
      assert.deepStrictEqual(await names({ q: 'bluefin' }), [CHEN]);
      assert.deepStrictEqual(await names({ q: 'chen_li@' }), [CHEN]);
      const [a] = (await list({ q: 'PRICING' })).conversations;
      assert.deepStrictEqual([a.name, a.match.kind, a.match.text], [ASHA, 'message', 'Yes, send me the pricing']);
      const [t] = (await list({ q: 'cooling jobs' })).conversations;
      assert.equal(t.name, CHEN);
      assert.match(t.match.text, /cooling jobs/);
      assert.deepStrictEqual(await names({ q: '100%' }), [BEN]);
      assert.deepStrictEqual(await names({ q: '1_0' }), [], '_ is not a wildcard');
      assert.deepStrictEqual(await names({ q: 'sales_intro' }), [], 'the internal template name is not a match');
      assert.deepStrictEqual(await names({ q: 'zzz' }), []);
    });
    await test(`filters combine, ${mode}`, async () => {
      assert.deepStrictEqual(await names({ view: 'waiting' }), [ASHA, CHEN]);
      assert.deepStrictEqual(await names({ view: 'interested' }), [ASHA]);
      assert.deepStrictEqual(await names({ tag: 'question' }), [CHEN]);
      assert.deepStrictEqual(await names({ tag: 'none' }), [NONE]);
      assert.deepStrictEqual(await names({ campaign: 'c2' }), [BEN]);
      assert.deepStrictEqual(await names({ number: 'n2' }), [BEN]);
      assert.deepStrictEqual(await names({ window: 'closed' }), [NONE, BEN]);
      assert.deepStrictEqual(await names({ window: 'open', drafts: 'yes' }), [CHEN]);
      assert.deepStrictEqual(await names({ assigned: 'mine', label: 'Hot lead' }), [BEN]);
      assert.deepStrictEqual(await names({ assigned: 'none', view: 'waiting', campaign: 'c1' }), [ASHA]);
      const d = await list({ view: 'waiting' });
      assert.deepStrictEqual(d.counts.tags, { interested: 1, question: 1 });
      assert.deepStrictEqual([d.total, d.all], [2, 4]);
    });
    await test(`sorting, ${mode}`, async () => {
      assert.deepStrictEqual(await names({ sort: 'oldest' }), [BEN, CHEN, ASHA, NONE]);
      assert.deepStrictEqual(await names({ sort: 'name' }), [ASHA, BEN, CHEN, NONE]);
      assert.deepStrictEqual(await names({ sort: 'waiting' }), [CHEN, ASHA, NONE, BEN]);
      assert.deepStrictEqual(await names({ sort: 'closing' }), [CHEN, ASHA, NONE, BEN]);
    });
    await test(`only chats waiting for the team, for the overview, ${mode}`, async () => {
      assert.deepStrictEqual(await names({ attention: '1' }), [ASHA, CHEN]);
    });
  }

  for (summaryTable of [false, true]) {
    await test(`1,500 chats: search, filter, sort and page reach the oldest one ${summaryTable ? 'with' : 'before'} the database script`, async () => {
      seed();
      tables.channel_messages = [];
      tables.leads = [];
      for (let i = 0; i < 1500; i++) tables.channel_messages.push(msg(i, 'outbound', i + 30, `note ${i}`), msg(i, 'inbound', i + 25, i === 1499 ? 'the oldest needle' : 'ok', says(i % 2 ? 'positive' : 'other')));
      requests = [];
      const first = await list();
      assert.deepStrictEqual([first.conversations.length, first.total, first.counts.views.interested], [100, 1500, 750]);
      const perLoad = requests.length;
      assert.equal((await list({ limit: '300' })).conversations.length, 300);
      assert.equal((await list({ sort: 'oldest' })).conversations[0].contact, phone(1499));
      assert.equal((await list({ q: 'needle' })).conversations[0].contact, phone(1499));
      assert.equal((await list({ view: 'interested' })).total, 750);
      console.log(`   (${perLoad} database requests for one screen of the list)`);
    });
  }
  console.log(`\n${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
