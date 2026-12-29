/**
 * Runs the real Conversations and Send routes against an in-memory database and a fake Meta:
 *  A. a customer wrote an hour ago: the chat is open and a typed message goes out
 *  B. with the AI sending by itself, a typed message needs takeOver; with it the AI is paused and it goes out
 *  C. if Meta refuses that message, the chat is handed back to the AI
 *  D. while a person has the chat (paused), typing keeps working
 *  E. more than 24 hours later the typed message is refused and only a template can go
 *  F. a sent template shows as the words the customer read
 *  G. the WhatsApp overview and the AI's chat history use those words too, and the AI never sees a failed send
 * Run: node scripts/verify_whatsapp_live_chat.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');

process.env.SUPABASE_URL = 'https://fake.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
process.env.META_SYSTEM_USER_TOKEN = 'test-token';
process.env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID = '111';

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
mock('lib/whatsapp/auth.ts', { requireWhatsAppAccess: async () => ({ workspaceId: 'ws1', userId: 'u1', email: 'sam@example.com' }) });
mock('lib/whatsapp/rate-limit.ts', { WA_RATE_LIMITS: { send: {} }, enforceWhatsAppRateLimit: async () => null });
/** what the AI was last asked */
let asked;
mock('lib/email/ai-model-router.ts', {
  runRoutedAgentTurn: async (input) => {
    asked = input.messages;
    return { text: 'Happy to help.', usage: { completion: 3 } };
  },
});

let tables;
let metaFails = false;
let sent = [];
/** just enough of PostgREST: eq / in / is filters, order, limit, insert, upsert, update */
function rest(url, init) {
  const u = new URL(url);
  const name = u.pathname.split('/').pop();
  // the chat list's own table: as before its database script, so the list is read from the messages
  if (name === 'whatsapp_chat_summaries' && !tables[name]) return new Response(JSON.stringify({ code: 'PGRST205', message: 'no such table' }), { status: 404 });
  const rows = (tables[name] ||= []);
  const filters = [...u.searchParams].filter(([k]) => !['select', 'order', 'limit', 'on_conflict'].includes(k));
  const match = (r) => filters.every(([k, v]) => {
    const val = k.startsWith('meta->>') ? String(r.meta?.[k.slice(7)]) : r[k];
    if (v.startsWith('eq.')) return String(val) === v.slice(3);
    if (v.startsWith('neq.')) return String(val) !== v.slice(4);
    if (v.startsWith('in.(')) return v.slice(4, -1).split(',').map((x) => decodeURIComponent(x.replace(/^"|"$/g, ''))).includes(String(val));
    if (v === 'is.null') return val === null || val === undefined;
    if (v === 'not.is.null') return val !== null && val !== undefined;
    if (v.startsWith('gte.')) return String(val) >= v.slice(4);
    return true;
  });
  const method = init?.method || 'GET';
  let out;
  if (method === 'POST') {
    const body = [].concat(JSON.parse(init.body));
    const keys = u.searchParams.get('on_conflict')?.split(',');
    out = body.map((b) => {
      const old = keys && rows.find((r) => keys.every((k) => r[k] === b[k]));
      if (old) return Object.assign(old, b);
      const row = { id: `${name}-${rows.length + 1}`, ...b };
      if (name === 'channel_messages') row.sent_at ||= new Date().toISOString();
      rows.push(row);
      return row;
    });
  } else if (method === 'PATCH') {
    out = rows.filter(match).map((r) => Object.assign(r, JSON.parse(init.body)));
  } else {
    out = rows.filter(match);
    const order = u.searchParams.get('order');
    if (order) {
      const [col, dir] = order.split(',')[0].split('.');
      out = [...out].sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (dir === 'desc' ? -1 : 1));
    }
    out = out.slice(0, Number(u.searchParams.get('limit') || 10000)).map((r) => ({ ...r }));
  }
  return new Response(JSON.stringify(out), { status: 200, headers: { 'content-range': `0-0/${out.length}` } });
}
global.fetch = async (url, init) => {
  if (String(url).startsWith('https://fake.supabase.co')) return rest(String(url), init);
  if (String(url).startsWith('https://graph.facebook.com')) {
    if (metaFails) return new Response(JSON.stringify({ error: { message: 'Temporary problem', code: 131000 } }), { status: 500 });
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { status: 200 });
  }
  throw new Error(`unexpected request: ${url}`);
};

const sendRoute = require(path.join(root, 'app/api/whatsapp/send/route.ts'));
const chats = require(path.join(root, 'app/api/whatsapp/conversations/route.ts'));
const { composerState, readableBody } = require(path.join(root, 'lib/whatsapp/chat.ts'));

const CONTACT = '+919876543210';
const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();
function seed({ inboundHoursAgo, aiSends }) {
  sent = [];
  metaFails = false;
  tables = {
    channel_messages: [{ id: 'm0', workspace_id: 'ws1', channel: 'whatsapp', direction: 'inbound', status: 'received', contact: CONTACT, contact_name: 'Naveen', body: 'Book quick call', sent_at: hoursAgo(inboundHoursAgo), message_type: 'text', meta: {} }],
    workspace_settings: aiSends ? [{ workspace_id: 'ws1', key: 'whatsapp.ai', value: { requireApprovalFirst: false } }] : [],
    workspaces: [{ id: 'ws1', name: 'ScalePods', owner_id: 'u1' }],
    whatsapp_templates: [{ workspace_id: 'ws1', name: 'sales_intro', body_text: 'Hi {{1}}, a quick note from {{2}}.' }],
    contact_holds: [], global_blocklist: [], whatsapp_connections: [], whatsapp_ai_drafts: [], leads: [],
  };
}
const send = async (body) => {
  const res = await sendRoute.POST(new Request('https://app.test/api/whatsapp/send', { method: 'POST', body: JSON.stringify(body) }), {});
  return { status: res.status, body: await res.json() };
};
const thread = async () => (await chats.GET(new Request(`https://app.test/api/whatsapp/conversations?contact=${encodeURIComponent(CONTACT)}`), {})).json();
const stateOf = (t) => composerState({ optedOut: t.opted_out, windowOpen: t.window.windowOpen, aiMode: t.ai.mode, held: Boolean(t.hold) });
const activeHolds = () => tables.contact_holds.filter((h) => !h.released_at);

(async () => {
  // A
  seed({ inboundHoursAgo: 1, aiSends: false });
  assert.equal(stateOf(await thread()), 'type');
  let r = await send({ to: CONTACT, text: 'Sure, when suits you?' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(sent[0].type, 'text');
  assert.equal(activeHolds().length, 0);
  let t = await thread();
  assert.equal(t.messages.at(-1).body, 'Sure, when suits you?');
  assert.equal(t.messages.at(-1).by, 'sam@example.com');
  console.log('PASS A: typed message goes out inside 24 hours');

  // B
  seed({ inboundHoursAgo: 1, aiSends: true });
  assert.equal(stateOf(await thread()), 'type_takes_over');
  r = await send({ to: CONTACT, text: 'Hello' });
  assert.equal(r.status, 409);
  assert.equal(sent.length, 0);
  r = await send({ to: CONTACT, text: 'Hello', takeOver: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(activeHolds().length, 1);
  const hours = (Date.parse(activeHolds()[0].until) - Date.now()) / 3600_000;
  assert.ok(hours > 23.9 && hours <= 24, `paused for ${hours} hours`);
  console.log('PASS B: sending takes the chat over from the AI for 24 hours');

  // D (same chat, now held)
  assert.equal(stateOf(await thread()), 'type');
  r = await send({ to: CONTACT, text: 'And one more thing' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  console.log('PASS D: typing keeps working while the AI is paused');

  // C
  seed({ inboundHoursAgo: 1, aiSends: true });
  metaFails = true;
  r = await send({ to: CONTACT, text: 'Hello', takeOver: true });
  assert.equal(r.status, 502);
  assert.equal(activeHolds().length, 0);
  console.log('PASS C: a failed send hands the chat back to the AI');

  // E
  seed({ inboundHoursAgo: 25, aiSends: false });
  assert.equal(stateOf(await thread()), 'template');
  r = await send({ to: CONTACT, text: 'Hello' });
  assert.equal(r.status, 409);
  assert.equal(sent.length, 0);
  r = await send({ to: CONTACT, template: { name: 'sales_intro', bodyParams: ['Naveen', 'ScalePods'] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  console.log('PASS E: after 24 hours only a template goes out');

  // F
  t = await thread();
  assert.equal(t.messages.at(-1).body, 'Hi Naveen, a quick note from ScalePods.');
  const list = await (await chats.GET(new Request('https://app.test/api/whatsapp/conversations'), {})).json();
  assert.equal(list.conversations[0].last_body, 'Hi Naveen, a quick note from ScalePods.');
  assert.equal(readableBody('[template sales_gone_now] Naveen | -', new Map()), 'Template “gone now”: Naveen');
  assert.equal(readableBody('plain words', new Map()), 'plain words');
  console.log('PASS F: templates read as the customer saw them');

  // G
  const realApi = require(path.join(root, 'lib/platform/api.ts'));
  mock('lib/platform/api.ts', { ...realApi, requireRealWorkspace: async () => ({ workspaceId: 'ws1' }) });
  const overview = require(path.join(root, 'app/api/channels/[channel]/route.ts'));
  const o = await (await overview.GET(new Request('https://app.test/api/channels/whatsapp?view=overview'), { params: Promise.resolve({ channel: 'whatsapp' }) })).json();
  assert.ok(o.recent.some((m) => m.body === 'Hi Naveen, a quick note from ScalePods.'), JSON.stringify(o.recent));
  assert.ok(!o.recent.some((m) => m.body.startsWith('[template')));
  tables.channel_messages.push({ id: 'failed', workspace_id: 'ws1', channel: 'whatsapp', direction: 'outbound', status: 'failed', contact: CONTACT, body: 'never arrived', sent_at: new Date().toISOString(), message_type: 'text', meta: {} });
  const { draftWhatsAppReply } = require(path.join(root, 'lib/whatsapp/ai-reply.ts'));
  const draft = await draftWhatsAppReply('ws1', CONTACT);
  assert.equal(draft.ok, true, JSON.stringify(draft));
  const said = asked.map((m) => m.content);
  assert.ok(said.includes('Hi Naveen, a quick note from ScalePods.'), JSON.stringify(said));
  assert.ok(!said.includes('never arrived'));
  console.log('PASS G: the overview and the AI see what the customer read');
  console.log('\nAll live chat checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
