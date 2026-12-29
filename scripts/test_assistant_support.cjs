/**
 * ScalePods AI: which turns read the workspace's own data, which model answers, how screenshots and files
 * reach it, streaming, and the answers to common "why isn't this working" problems.
 * No database, AI or provider is called: stand-ins answer. Run: node scripts/test_assistant_support.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const zlib = require('zlib');
const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => { const f = require.resolve(path.join(root, rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
const load = (rel) => require(path.join(root, rel));

// ---- a stand-in database that understands the filters these reads use ----
let tables = {};
const writes = [];
function get(q) {
  const [table, query = ''] = q.split('?');
  let rows = [...(tables[table] ?? [])];
  let limit = 1000;
  let order = null;
  for (const part of query.split('&').filter(Boolean)) {
    const at = part.indexOf('=');
    const key = part.slice(0, at);
    const value = decodeURIComponent(part.slice(at + 1));
    if (key === 'select' || key === 'on_conflict') continue;
    if (key === 'limit') { limit = Number(value); continue; }
    if (key === 'order') { order = value.split(',')[0].split('.'); continue; }
    const test = (col, expr) => {
      const [op, ...rest] = expr.split('.');
      const want = rest.join('.');
      if (op === 'not') return (r) => !test(col, want)(r);
      const read = (r) => (col.includes('->>') ? r[col.split('->>')[0]]?.[col.split('->>')[1]] : r[col]);
      if (op === 'eq') return (r) => String(read(r)) === want;
      if (op === 'neq') return (r) => String(read(r)) !== want;
      if (op === 'is') return (r) => (want === 'null' ? read(r) == null : String(read(r)) === want);
      if (op === 'in') { const set = want.slice(1, -1).split(',').map((x) => decodeURIComponent(x.replace(/^"|"$/g, ''))); return (r) => set.includes(String(read(r))); }
      if (op === 'gte') return (r) => String(read(r)) >= want;
      if (op === 'like' || op === 'ilike') {
        const re = new RegExp(`^${want.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, op === 'ilike' ? 'i' : '');
        return (r) => re.test(String(read(r) ?? ''));
      }
      throw new Error(`stand-in database: unknown filter ${op}`);
    };
    // a column the row doesn't carry (workspace_id, channel) is taken as matching
    if (key === 'or') {
      const tests = value.slice(1, -1).split(',').map((c) => { const [col, ...e] = c.split('.'); return test(col, e.join('.')); });
      rows = rows.filter((r) => tests.some((t) => t(r)));
    } else {
      const t = test(key, value);
      rows = rows.filter((r) => (key.includes('->>') || key in r ? t(r) : true));
    }
  }
  if (order) rows.sort((a, b) => String(a[order[0]]).localeCompare(String(b[order[0]])) * (order[1] === 'desc' ? -1 : 1));
  return rows.slice(0, limit);
}
const db = {
  get: async (q) => get(q),
  count: async (q) => get(q).length,
  insert: async (table, rows) => { writes.push({ table, rows }); return [].concat(rows); },
  update: async (q, patch) => { writes.push({ table: q, patch }); return []; },
  remove: async () => { writes.push({ remove: true }); },
  rpc: async () => [],
};
class SupabaseError extends Error {}
mock('lib/supabase/admin.ts', { db, eq: (v) => `eq.${encodeURIComponent(v)}`, supabaseConfigured: () => true, SupabaseError });
mock('lib/email/supabase/admin.ts', { createAdminClient: () => { throw new Error('nothing may be called'); } });
mock('lib/platform/api.ts', { requireUser: async () => { throw new Error('no session in tests'); } });
// phone parsing isn't used by these reads and needs an installed package
mock('lib/leads/phone.ts', {});
// the Reply Agent engine needs mail libraries; its agent choice is stood in for here
mock('lib/email/reply-agent-engine.ts', { selectMatchingReplyAgent: (agents) => agents.find((a) => a.campaign_scope === 'all') || null });
let credits = 100;
mock('lib/credits/charge.ts', {
  getAvailableCredits: async () => credits,
  isOutOfCredits: async () => credits < 0.01,
  chargeWorkspaceCredits: async () => ({}),
  creditsForModelCall: () => ({ credits: 0, costUsd: 0 }),
  __resetCreditCache: () => {},
});
mock('lib/platform/llm-usage.ts', { recordLlm: async () => {}, llmFetch: () => async () => { throw new Error('nothing may be called'); }, llmCost: () => 0 });
mock('lib/email/ai-budget.ts', { isWorkspaceOverAiBudget: async () => false, emailLlmFetch: () => async () => { throw new Error('nothing may be called'); } });
const settled = [];
mock('lib/ai/core/credits.ts', {
  CreditSystemUnavailableError: class extends Error {},
  consumeFreeChatTurn: async () => ({ allowed: true, used_today: 1, daily_limit: 60 }),
  reserveTurnCredits: async () => ({ ok: true, available: 100 }),
  releaseTurnCredits: async () => ({}),
  settleTurnCredits: async (x) => { settled.push(x); return { charged: x.actualCredits, available: 90 }; },
});

let passed = 0;
const ok = (label) => { passed++; console.log(`✓ ${label}`); };

const WS = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-29T09:30:00Z');
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60000).toISOString();

(async () => {
  const { classifyIntentTier } = load('lib/ai/core/classifier.ts');
  const { selectAssistantModel, describesProblem } = load('lib/ai/core/models.ts');

  const problems = [
    'why did ai didn\'t respond to this person',
    'why did the AI not reply to Priya?',
    'my whatsapp is not sending',
    'the AI is not replying to my leads',
    'Ravi said hello and got no response',
    'why are my emails going to spam?',
    'campaign is stuck',
    'the number won\'t connect',
    'template failed',
    'customers are not receiving anything',
  ];
  for (const m of problems) assert.equal(classifyIntentTier({ message: m }).tier, 'metered_agent', `"${m}" should read their data`);
  for (const m of ['how do I fix a bounced email?', 'how do I connect a WhatsApp number', 'what is a utility template', 'hello', 'thanks']) {
    assert.equal(classifyIntentTier({ message: m }).tier, 'free_chat', `"${m}" should be free`);
  }
  assert.equal(classifyIntentTier({ message: 'and Ravi?', followsLiveCheck: true }).reason, 'follow_up_to_live_check');
  assert.equal(classifyIntentTier({ message: 'thanks', followsLiveCheck: true }).tier, 'free_chat');
  assert.equal(describesProblem('write me a follow up sequence'), false);
  ok('problem reports and their follow-ups read the workspace; how-tos and thanks stay free');

  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(selectAssistantModel({ message: 'hi', free: true, preferred: 'gpt-6.1-terra' }).model, 'gpt-6-luna');
  assert.equal(selectAssistantModel({ message: 'what is this', attachments: [{ kind: 'image' }] }).model, 'gpt-6.1-terra');
  assert.equal(selectAssistantModel({ message: 'read this', attachments: [{ kind: 'document' }] }).model, 'gpt-6.1-terra');
  assert.equal(selectAssistantModel({ message: 'why did they get no reply' }).model, 'gpt-6.1-terra');
  assert.equal(selectAssistantModel({ message: 'list my campaigns' }).model, 'gpt-6-luna');
  assert.equal(selectAssistantModel({ message: 'why is it stuck', preferred: 'gpt-6-luna' }).model, 'gpt-6-luna');
  process.env.ANTHROPIC_API_KEY = 'test';
  assert.equal(selectAssistantModel({ message: 'x', preferred: 'claude-haiku-5-5' }).model, 'claude-haiku-5-5');
  assert.equal(selectAssistantModel({ message: 'x', preferred: 'claude-haiku-5-5', attachments: [{ kind: 'image' }] }).model, 'gpt-6.1-terra');
  delete process.env.ANTHROPIC_API_KEY;
  ok('screenshots, files and troubleshooting go to gpt-6.1-terra; the picker is honoured');

  const { createAnswerStream, splitAnswer } = load('lib/ai/core/answer-stream.ts');
  let out = '';
  const s = createAnswerStream((d) => { out += d; });
  for (const piece of ['They got no reply', ' <- see.\n<<ne', 'xt>>\nOpen settings\nAsk again']) s.push(piece);
  s.end();
  assert.equal(out, 'They got no reply <- see.\n');
  out = '';
  s.reset();
  for (const piece of ['{"content":', '"hi"}']) s.push(piece);
  s.end();
  assert.equal(out, '');
  assert.deepEqual(splitAnswer('Cause.\n<<next>>\n- One\n2. Two'), { content: 'Cause.', nextSteps: ['One', 'Two'] });
  assert.equal(splitAnswer('{"content":"Old shape","next_steps":["a"]}').content, 'Old shape');
  ok('words stream as written and the follow-up marker never shows');

  const { classifyUpload, extractAttachmentText } = load('lib/ai/attachments.ts');
  assert.equal(classifyUpload('application/vnd.ms-excel', 'leads.csv').storageMime, 'text/csv');
  assert.equal(classifyUpload('', 'notes.md').storageMime, 'text/markdown');
  assert.equal(classifyUpload('application/pdf', 'offer.pdf').format, 'pdf');
  assert.equal(classifyUpload('', 'brief.docx').storageMime, 'text/plain');
  assert.equal(classifyUpload('audio/x-m4a', 'note.m4a').storageMime, 'audio/mp4');
  assert.equal(classifyUpload('image/png', 'screenshot-1.png').kind, 'image');
  assert.equal(classifyUpload('application/zip', 'a.zip'), null);
  // a one-file zip, the shape of a .docx
  const zip = (name, body) => {
    const data = zlib.deflateRawSync(Buffer.from(body));
    const n = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt16LE(n.length, 28);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + n.length + data.length, 16);
    return Buffer.concat([local, n, data, central, n, end]);
  };
  assert.equal(await extractAttachmentText('docx', zip('word/document.xml', '<w:p><w:r><w:t>Our price is 40</w:t></w:r></w:p>')), 'Our price is 40');
  assert.equal(await extractAttachmentText('docx', Buffer.from('not a zip')), '');
  assert.equal(await extractAttachmentText('text', Buffer.from('a,b\n1,2')), 'a,b\n1,2');
  ok('file types are accepted by name and stored as a type the bucket takes');

  // ---- OpenAI Responses: image in, a tool round, reasoning carried back, words streamed ----
  const sent = [];
  const sse = (events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 });
  const rounds = [
    [{ type: 'response.completed', response: { output: [{ type: 'reasoning', id: 'rs_1', encrypted_content: 'x' }, { type: 'function_call', call_id: 'c1', name: 'diagnose_whatsapp_chat', arguments: '{}' }], usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 40 }, output_tokens: 10 } } }],
    [{ type: 'response.output_text.delta', delta: 'No rule matched.' }, { type: 'response.output_text.delta', delta: '\n<<next>>\nAdd a rule' }, { type: 'response.completed', response: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'No rule matched.\n<<next>>\nAdd a rule' }] }], usage: { input_tokens: 200, output_tokens: 20 } } }],
  ];
  const realFetch = global.fetch;
  global.fetch = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return sse(rounds.shift()); };
  process.env.OPENAI_API_KEY = 'test';

  const registry = load('lib/ai/core/registry.ts');
  registry.registerAgentPlugins([load('lib/ai/plugins/core.ts').corePlugin, load('lib/ai/plugins/support.ts').supportPlugin]);
  const { runUnifiedAiTurn } = load('lib/ai/core/router.ts');

  tables = {
    whatsapp_connections: [{ status: 'active', display_phone_number: '+91 90000 00000' }],
    workspace_settings: [{ key: 'whatsapp.ai', value: { requireApprovalFirst: false, businessHoursOnly: false, maxAutoReplies: 5, otherMessages: 'silent', triggers: [{ id: 't', name: 'Pricing', intent: 'pricing', action: 'auto_reply', enabled: true, prompt: '' }] } }],
    workspaces: [{ name: 'Acme' }],
    channel_messages: [{ contact: '+919812345678', contact_name: 'Ravi', direction: 'inbound', status: 'received', body: 'hello there', message_type: 'text', sent_at: ago(20), meta: {} }],
  };
  const events = [];
  const turn = await runUnifiedAiTurn({
    workspaceId: WS, userId: 'u', userRole: 'owner',
    message: 'why did ai didn\'t respond to this person',
    images: [{ mime_type: 'image/png', signed_url: 'data:image/png;base64,AAAA' }],
    onEvent: (e) => events.push(e),
  });
  global.fetch = realFetch;
  assert.equal(sent.length, 2);
  assert.ok(sent[0].url.endsWith('/v1/responses'));
  assert.equal(sent[0].body.model, 'gpt-6.1-terra');
  assert.equal(sent[0].body.store, false);
  const userInput = sent[0].body.input.at(-1);
  assert.equal(userInput.content[1].type, 'input_image');
  assert.ok(sent[0].body.tools.some((t) => t.name === 'diagnose_whatsapp_chat' && t.strict === false));
  assert.ok(sent[1].body.input.some((i) => i.type === 'reasoning' && i.id === 'rs_1'), 'reasoning goes back with the tool result');
  const toolOut = sent[1].body.input.find((i) => i.type === 'function_call_output');
  assert.match(toolOut.output, /No AI reply rule covers/);
  assert.equal(events.filter((e) => e.type === 'token').map((e) => e.delta).join(''), 'No rule matched.\n');
  assert.equal(turn.content, 'No rule matched.');
  assert.deepEqual(turn.suggestedNextSteps.slice(0, 1), ['Add a rule']);
  assert.equal(turn.modelUsed, 'gpt-6.1-terra');
  // cached tokens are priced once
  assert.equal(settled.at(-1).inputTokens, 260);
  assert.equal(settled.at(-1).cachedTokens, 40);
  ok('a screenshot question reaches gpt-6.1-terra with the picture, checks the chat and streams the cause');

  // if the new model fails, the next one still answers
  const tried = [];
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    tried.push(body.model);
    if (body.model === 'gpt-6.1-terra') return new Response('model_not_found', { status: 404 });
    return sse([{ type: 'response.completed', response: { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Fine.' }] }], usage: {} } }]);
  };
  const { runAssistantModelStep } = load('lib/ai/core/model-runner.ts');
  const step = await runAssistantModelStep({ selection: { provider: 'openai', model: 'gpt-6.1-terra', effort: 'low', reason: 't' }, messages: [{ role: 'user', content: 'hi' }], tools: [], workspaceId: WS });
  global.fetch = realFetch;
  assert.deepEqual(tried, ['gpt-6.1-terra', 'gpt-6-luna']);
  assert.equal(step.modelUsed, 'gpt-6-luna');
  ok('a model that is unavailable falls back to gpt-6-luna');

  // ---- common WhatsApp problems ----
  const { diagnoseWhatsAppChat, diagnoseEmailReplies, checkWorkspaceSetup } = load('lib/ai/channel-tools/diagnose.ts');
  const base = tables;
  const rules = base.workspace_settings[0].value;
  const scene = async (change, args = {}) => {
    tables = JSON.parse(JSON.stringify(base));
    credits = 100;
    change(tables);
    return (await diagnoseWhatsAppChat(WS, args, NOW)).data;
  };
  const causes = (d) => d.what_stands_in_the_way.map((f) => f.cause).join(' | ');
  const withRules = (value) => (t) => { t.workspace_settings[0].value = { ...rules, ...value }; };
  const catchAll = withRules({ triggers: [{ id: 'a', name: 'Anything else', intent: 'any', action: 'auto_reply', enabled: true, prompt: '' }] });

  let d = await scene(() => {});
  assert.match(causes(d), /No AI reply rule covers/);
  d = await scene(withRules({ requireApprovalFirst: true }), { who: 'Ravi' });
  assert.match(causes(d), /No AI reply rule covers/);
  d = await scene(withRules({ otherMessages: 'reply' }));
  assert.doesNotMatch(causes(d), /No AI reply rule/);
  // the holding message is not the answer
  d = await scene((t) => { catchAll(t); t.channel_messages.push({ contact: '+919812345678', direction: 'outbound', status: 'delivered', body: 'Our team has it', sent_at: ago(19), meta: { ai: true, holding: true } }); }, { who: 'Ravi' });
  assert.equal(d.replied, false);
  assert.match(causes(d), /only sent your "our team has it" message/);
  d = await scene((t) => { catchAll(t); t.whatsapp_ai_drafts = [{ contact: '+919812345678', status: 'pending', body: 'Hi Ravi!', created_at: ago(19) }]; }, { who: '98123 45678' });
  assert.match(causes(d), /waits for your approval/);
  d = await scene((t) => { catchAll(t); t.contact_holds = [{ contact: '+919812345678', released_at: null, until: null, reason: 'Taken over', created_at: ago(60) }]; });
  assert.match(causes(d), /paused/);
  d = await scene((t) => { catchAll(t); credits = 0; });
  assert.match(causes(d), /no AI credits/);
  d = await scene((t) => { catchAll(t); t.channel_messages[0].sent_at = ago(60 * 30); });
  assert.match(causes(d), /more than 24 hours/);
  d = await scene((t) => { catchAll(t); t.whatsapp_connections = []; });
  assert.match(causes(d), /No WhatsApp number is connected/);
  d = await scene((t) => { t.workspace_settings = []; });
  assert.match(causes(d), /never set up/);
  d = await scene((t) => { catchAll(t); t.global_blocklist = [{ type: 'phone', value: '+919812345678', resubscribed_at: null }]; });
  assert.match(causes(d), /opted out/);
  d = await scene((t) => { catchAll(t); t.channel_messages.push({ contact: '+919812345678', direction: 'outbound', status: 'failed', body: 'Hi', error: 'Payment method missing', sent_at: ago(19), meta: { ai: true } }); });
  assert.match(causes(d), /Payment method missing/);
  d = await scene((t) => { t.channel_messages.push({ contact: '+919812345678', direction: 'outbound', status: 'delivered', body: 'Hi Ravi', sent_at: ago(19), meta: { ai: true } }); }, { who: 'Ravi' });
  assert.equal(d.replied, true);
  d = await scene(catchAll);
  assert.equal(d.what_stands_in_the_way.length, 0);
  assert.match(d.needs_a_person, /Help & support/);
  tables = JSON.parse(JSON.stringify(base));
  assert.equal((await diagnoseWhatsAppChat(WS, { who: 'Nobody Here' }, NOW)).ok, false);
  ok('WhatsApp: no rule, approval, pause, credits, window, number, setup, opt-out, send error, replied, unknown cause');

  // ---- common email problems ----
  const mail = { id: 'm1', thread_key: 'k1', direction: 'inbound', from_email: 'asha@client.com', subject: 'Re: hello', body_text: 'Is there a trial?', created_at: ago(60), received_at: ago(60), campaign_id: 'camp1', email_account_id: 'a1' };
  tables = { messages: [mail], email_accounts: [{ id: 'a1', email: 'me@acme.com', status: 'error', is_active: true, last_sync_error: 'Login expired' }], workspace_agents: [] };
  d = (await diagnoseEmailReplies(WS, { who: 'asha@client.com' })).data;
  assert.match(causes(d), /Login expired/);
  assert.match(causes(d), /No Reply Agent exists/);
  tables.email_accounts = [{ id: 'a1', email: 'me@acme.com', status: 'active', is_active: true }];
  tables.workspace_agents = [{ id: 'g', name: 'Sales', agent_type: 'reply_agent', status: 'active', mode: 'review', campaign_scope: 'all', created_at: ago(900) }];
  tables.ai_reply_drafts = [{ thread_key: 'k1', status: 'pending', suggested_body: 'Yes, 14 days.', created_at: ago(58) }];
  d = (await diagnoseEmailReplies(WS, {})).data;
  assert.match(causes(d), /waits for your approval/);
  tables.ai_reply_drafts = [];
  tables.ai_agent_runs = [{ thread_key: 'k1', outcome: 'skipped_cap', summary: 'Max auto-replies reached', created_at: ago(58) }];
  d = (await diagnoseEmailReplies(WS, {})).data;
  assert.match(causes(d), /Max auto-replies reached/);
  d = (await diagnoseEmailReplies(WS, { who: 'ghost@nowhere.com' })).data;
  assert.equal(d.mail_found, false);
  ok('email: inbox error, no agent, draft waiting, agent’s own reason, mail never arrived');

  tables = { ...base, email_accounts: [], campaigns: [{ name: 'Spring', status: 'paused', channel: 'email', pause_reason: 'High bounce rate' }] };
  const setup = (await checkWorkspaceSetup(WS, NOW)).data;
  assert.equal(setup.campaigns_not_running[0].why_paused, 'High bounce rate');
  assert.equal(setup.whatsapp.ai_replies.set_up, true);
  assert.equal(writes.length, 0, 'troubleshooting never writes');
  ok('workspace check reports paused campaigns and writes nothing');

  console.log(`\n${passed} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
