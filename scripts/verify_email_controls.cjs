/**
 * Runs the real code for the email inbox and campaign controls against an in-memory database:
 *  - "new leads per day" holds back first emails but not follow-ups
 *  - the automatic A/B winner waits for enough sends and a clear lead
 *  - CC / BCC / files reach the built message; forward keeps the lead's conversation clean
 *  - quoted mail is stripped of tracking and unsubscribe links
 *  - reminders clear when the person replies
 *  - placement test limits, folder mapping and content
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_email_controls.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
process.env.APP_PUBLIC_URL = 'https://sales.example.com';
process.env.UNSUBSCRIBE_TOKEN_SECRET = 'x'.repeat(40);

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const load = (rel) => require(path.join(root, rel));
let db;
const sentMail = [];
let originalMail = null;
const noop = async () => {};
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/worker-heartbeats.ts', { recordWorkerStart: noop, recordWorkerFinish: noop });
mock('lib/email/billing/quotas.ts', {
  getWorkspaceEntitlements: async () => ({}),
  canDispatchForWorkspace: async () => ({ allowed: true }),
  getDispatchInboxPolicyForWorkspace: async () => ({ allowedAccountIds: null }),
});
mock('lib/email/quotas.ts', {
  checkCanSendEmails: async () => ({ allowed: true, remaining: 1000, limit: 1000, used: 0 }),
  incrementMonthlySends: noop,
});
mock('lib/email/bounce-guard.ts', { evaluateAndEnforceCampaignBounceGuard: async () => ({ campaignPaused: false }) });
mock('lib/email/suppression.ts', {
  isEmailSuppressed: async (_a, _w, email) => (email === 'gone@x.com' ? { reason: 'unsubscribed' } : null),
});
mock('lib/email/ops-telemetry.ts', {
  getOpsDb: () => db, extractProviderCode: () => null, recordSendAttempt: noop, recordJobEvent: noop,
  recordConnectionEvent: noop, recordOpsWorkerHeartbeat: noop, recordBillingWebhookEvent: noop, recordOpsErrorEvent: noop,
});
mock('lib/email/crypto.ts', { decryptCredential: () => JSON.stringify({ password: 'pw' }), encryptCredential: (x) => x });
mock('lib/email/smtp-imap.ts', {
  sendEmailViaSmtp: async (m) => {
    sentMail.push(m);
    return { messageId: `<sent${sentMail.length}@x>`, threadId: `<sent${sentMail.length}@x>` };
  },
  createSafeImapClient: () => { throw new Error('no network in tests'); },
});
mock('lib/email/original-message.ts', {
  fetchOriginalMessage: async () => originalMail,
  realAttachments: (m) => m.attachments || [],
  openImapForAccount: async () => { throw new Error('no network in tests'); },
});

const { runDispatchPass } = load('lib/email/supabase-dispatch.ts');
const { chooseWinner, pickAbWinners } = load('lib/email/ab-winner.ts');
const extras = load('lib/email/mail-extras.ts');
const unibox = load('lib/email/supabase-unibox.ts');
const { listReminders, saveReminder } = load('lib/email/reminders.ts');
const placement = load('lib/email/placement-test.ts');
const { placementContent } = load('lib/email/placement-content.ts');
const { newInboxRampDefaults, computeEffectiveDailyLimit } = load('lib/email/send-ramp.ts');

const NOW = new Date('2026-12-16T10:00:00.000Z'); // Wednesday, inside the window
const minsAgo = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const WS = 'ws1';
const inbox = (id, extra = {}) => ({
  id, workspace_id: WS, email: `${id}@sender.com`, provider: 'custom_imap_smtp',
  smtp_host: 'smtp.sender.com', smtp_port: 465, imap_host: 'imap.sender.com', imap_port: 993,
  credentials_encrypted: 'enc', is_active: true, status: 'active', connection_status: 'connected',
  daily_send_limit: 50, emails_sent_today: 0, min_wait_minutes: 1, last_sent_at: minsAgo(60),
  slow_ramp_enabled: false, created_at: minsAgo(100000), updated_at: minsAgo(100), ...extra,
});
const campaign = (extra = {}) => ({
  id: 'c1', workspace_id: WS, name: 'Test', status: 'active', timezone: 'UTC',
  send_days: ['mon', 'tue', 'wed', 'thu', 'fri'], send_window_start: '08:00', send_window_end: '18:00',
  min_delay_seconds: 0, max_delay_seconds: 0, track_opens: false, track_clicks: false, ...extra,
});

async function newLeadCap() {
  const lead = (n, cl = {}) => ({
    id: `cl${n}`, campaign_id: 'c1', workspace_id: WS, lead_id: `l${n}`, status: 'pending',
    current_step_order: 1, next_send_at: minsAgo(30 - n), created_at: minsAgo(100), ...cl,
  });
  const followUp = lead(9, {
    current_step_order: 2, sent_at: minsAgo(3000), assigned_account_id: 'a5', last_message_id: '<p@x>', root_message_id: '<p@x>', next_send_at: minsAgo(1),
  });
  const leadRows = [lead(1), lead(2), lead(3), followUp];
  db = createFakeSupabase({
    campaigns: [campaign({ new_leads_per_day: 2 })],
    campaign_steps: [
      { id: 's1', campaign_id: 'c1', step_order: 1, schedule_mode: 'relative', delay_days: 0, variants: [{ id: 'v1', subject: 'Hello', body: 'Hi', weight: 100 }] },
      { id: 's2', campaign_id: 'c1', step_order: 2, schedule_mode: 'relative', delay_days: 2, variants: [{ id: 'v2', subject: '', body: 'Again', weight: 100 }] },
    ],
    // one inbox per send, so the gap between sends doesn't get in the way
    campaign_accounts: ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => ({ campaign_id: 'c1', email_account_id: id })),
    email_accounts: ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => inbox(id)),
    leads: leadRows.map((l) => ({ id: l.lead_id, workspace_id: WS, email: `${l.lead_id}@prospect.com`, verification_status: 'valid' })),
    campaign_leads: leadRows,
    workspaces: [{ id: WS, physical_address: '1 Main St' }],
    messages: [],
  });
  const sends = [];
  const pass = () =>
    runDispatchPass(WS, {
      nowOverride: NOW,
      dryRunTransport: async (ctx) => {
        sends.push(ctx.to);
        return { messageId: `<m${sends.length}@x>`, threadId: `t${sends.length}` };
      },
    });
  await pass();
  await pass();
  const firsts = sends.filter((t) => !t.startsWith('l9@'));
  assert.strictEqual(firsts.length, 2, `two new leads only, got ${sends}`);
  assert.ok(sends.includes('l9@prospect.com'), `the follow-up still goes: ${sends}`);
  const waiting = db.tables?.campaign_leads || (await db.from('campaign_leads').select('*')).data;
  assert.strictEqual(waiting.find((l) => l.id === 'cl3').status, 'pending', 'third new lead waits');
  console.log('ok  new leads per day: first emails capped, follow-ups still sent');
}

async function abWinner() {
  const stat = (id, sent, replied) => ({ variant_id: id, name: id, sent, opened: 0, replied, positive_replies: 0 });
  assert.strictEqual(chooseWinner([stat('a', 99, 30), stat('b', 100, 1)]), null, 'not enough sends');
  assert.strictEqual(chooseWinner([stat('a', 100, 4), stat('b', 100, 0)]), null, 'too few replies');
  assert.strictEqual(chooseWinner([stat('a', 100, 11), stat('b', 100, 10)]), null, 'too close');
  assert.strictEqual(chooseWinner([stat('a', 100, 3), stat('b', 100, 10)]).variant_id, 'b');

  const step = { id: 's1', campaign_id: 'c1', step_order: 1, variants: [{ id: 'a', weight: 50 }, { id: 'b', weight: 50 }] };
  const leads = [];
  const messages = [];
  for (let i = 0; i < 200; i++) {
    const variant = i < 100 ? 'a' : 'b';
    const replied = (variant === 'a' && i < 3) || (variant === 'b' && i >= 188);
    leads.push({ id: `cl${i}`, campaign_id: 'c1', workspace_id: WS, status: replied ? 'replied' : 'sent', current_step_order: 1 });
    messages.push({ id: `m${i}`, campaign_id: 'c1', workspace_id: WS, direction: 'outbound', campaign_lead_id: `cl${i}`, step_order: 1, variant_id: variant });
  }
  db = createFakeSupabase({ campaign_steps: [step], campaign_leads: leads, messages });
  assert.strictEqual(await pickAbWinners(db, campaign(), [{ ...step }], NOW.toISOString()), 0, 'off unless asked');
  const live = [{ ...step }];
  assert.strictEqual(await pickAbWinners(db, campaign({ ab_auto_winner: true }), live, NOW.toISOString()), 1);
  const saved = (await db.from('campaign_steps').select('*').eq('id', 's1').single()).data.variants;
  assert.deepStrictEqual(saved.map((v) => v.weight), [0, 100]);
  assert.ok(saved[1].auto_winner_at, 'winner is marked');
  assert.strictEqual(await pickAbWinners(db, campaign({ ab_auto_winner: true }), live, NOW.toISOString()), 0, 'decided once');
  console.log('ok  A/B winner: needs 100 sends each and a clear lead, then decided once');
}

async function mailInput() {
  assert.deepStrictEqual(extras.parseAddressList('"Roe, Jo" <Jo@X.com>; a@y.com, a@y.com'), ['jo@x.com', 'a@y.com']);
  assert.throws(() => extras.requireAddresses('not-an-address', 'CC'), /not a valid/);
  const big = Buffer.alloc(3 * 1024 * 1024 + 1).toString('base64');
  assert.throws(() => extras.parseAttachments([{ name: 'a.bin', data: big }]), /3 MB/);
  assert.strictEqual(extras.parseAttachments([{ name: '../..\\x\r\ny.pdf', type: 'bad type', data: 'aGk=' }])[0].contentType, 'application/octet-stream');
  assert.deepStrictEqual(
    extras.replyAllRecipients({ to: 'lead@p.com', originalFrom: ['lead@p.com'], originalTo: ['me@sender.com', 'boss@p.com'], originalCc: ['cfo@p.com'], ownAddresses: ['Me@sender.com'] }),
    ['boss@p.com', 'cfo@p.com']
  );
  const quoted = extras.stripTrackingFromQuoted(
    '<p>Hi <a href="https://app/unsubscribe?t=1">Unsubscribe</a> <a href="https://app/api/email/t/c/abc">our site</a></p><img src="https://app/api/email/t/o/xyz"><script>x()</script>'
  );
  assert.ok(!/unsubscribe\?|t\/o\/|t\/c\/|script/i.test(quoted), quoted);
  assert.ok(quoted.includes('our site'));

  const { encodeMimeEmail } = load('lib/email/google.ts');
  const raw = Buffer.from(
    await encodeMimeEmail({ fromEmail: 'me@sender.com', to: 'a@p.com', cc: ['c@p.com'], bcc: ['h@p.com'], subject: 'S', body: '<p>x</p>', attachments: [{ filename: 'q.txt', content: Buffer.from('hi') }] }),
    'base64url'
  ).toString();
  assert.ok(/^Cc: c@p\.com/m.test(raw) && /^Bcc: h@p\.com/m.test(raw), 'Gmail needs Cc and Bcc headers');
  assert.ok(raw.includes('filename=q.txt'), 'attachment is in the message');
  console.log('ok  CC, BCC, files and quoted-mail cleaning');
}

async function replyAndForward() {
  const account = inbox('a1');
  const thread = [
    { id: '11111111-1111-1111-1111-111111111111', workspace_id: WS, thread_key: 'tk', direction: 'inbound', from_email: 'lead@p.com', to_email: account.email, subject: 'Pricing', body_text: 'Send it', body_html: '<p>Send it</p>', message_id: '<in@p>', received_at: minsAgo(10), created_at: minsAgo(10), campaign_id: 'c1', campaign_lead_id: 'cl1', lead_id: 'l1', email_account_id: 'a1', email_accounts: account },
  ];
  db = createFakeSupabase({ messages: thread, email_accounts: [account], campaign_leads: [{ id: 'cl1', thread_id: null }], unibox_internal_notes: [] });
  sentMail.length = 0;
  await unibox.sendUniboxReply({ workspaceId: WS, threadKey: 'tk', bodyText: 'price < 100 & more', cc: ['boss@p.com', 'lead@p.com'], bcc: ['crm@me.com'] });
  assert.deepStrictEqual(sentMail[0].cc, ['boss@p.com'], 'the main recipient is not repeated in CC');
  assert.deepStrictEqual(sentMail[0].bcc, ['crm@me.com']);
  assert.ok(sentMail[0].body.includes('price &lt; 100 &amp; more'), sentMail[0].body);
  await assert.rejects(unibox.sendUniboxReply({ workspaceId: WS, threadKey: 'tk', bodyText: 'x', cc: ['gone@x.com'], forceSend: true }), /suppressed/);

  originalMail = { html: '<p>Send it</p>', attachments: [{ filename: 'po.pdf', content: Buffer.from('pdf'), contentType: 'application/pdf' }] };
  sentMail.length = 0;
  const res = await unibox.forwardUniboxMessage({ workspaceId: WS, threadKey: 'tk', messageId: thread[0].id, to: ['team@me.com'], note: 'fyi', sentByUserId: 'u1' });
  assert.strictEqual(sentMail[0].to, 'team@me.com');
  assert.strictEqual(sentMail[0].subject, 'Fwd: Pricing');
  assert.strictEqual(sentMail[0].attachments[0].filename, 'po.pdf');
  assert.ok(sentMail[0].body.includes('From: lead@p.com'));
  const rows = (await db.from('messages').select('*')).data;
  const fwd = rows.find((r) => r.subject === 'Fwd: Pricing');
  assert.notStrictEqual(fwd.thread_key, 'tk', 'forward has its own conversation');
  assert.strictEqual(fwd.campaign_lead_id, null);
  assert.strictEqual(res.threadKey, fwd.thread_key);
  const notes = (await db.from('unibox_internal_notes').select('*')).data;
  assert.ok(/Forwarded "Pricing" to team@me.com/.test(notes[0].body));
  console.log('ok  reply with CC/BCC, suppression on copies, forward in its own conversation');
}

async function reminders() {
  db = createFakeSupabase({
    unibox_thread_states: [],
    messages: [{ id: 'm1', workspace_id: WS, thread_key: 'tk', direction: 'outbound', subject: 'Quote', from_email: 'a1@sender.com', to_email: 'lead@p.com', received_at: minsAgo(100) }],
  });
  await saveReminder(db, { workspaceId: WS, threadKey: 'tk', remindAt: minsAgo(1), userId: 'u1', nowIso: minsAgo(60), note: 'chase' });
  let list = await listReminders(db, WS, NOW.getTime());
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].due, true);
  assert.strictEqual(list[0].who, 'lead@p.com');
  await db.from('messages').insert({ id: 'm2', workspace_id: WS, thread_key: 'tk', direction: 'inbound', subject: 'Re: Quote', from_email: 'lead@p.com', received_at: minsAgo(5) });
  list = await listReminders(db, WS, NOW.getTime());
  assert.strictEqual(list.length, 0, 'their reply clears it');
  console.log('ok  reminders come due and clear when they reply');
}

async function placementTest() {
  assert.strictEqual(placement.gmailPlacement(['SPAM']), 'spam');
  assert.strictEqual(placement.gmailPlacement(['INBOX', 'CATEGORY_PROMOTIONS']), 'promotions');
  assert.strictEqual(placement.gmailPlacement(['INBOX']), 'inbox');
  const sender = inbox('a1', { daily_send_limit: 3, emails_sent_today: 2 });
  assert.throws(() => placement.planPlacementTest(sender, [sender], NOW.getTime()), /other connected inbox/);
  assert.throws(() => placement.planPlacementTest(sender, [inbox('a2'), inbox('a3')], NOW.getTime()), /1 sends left/);
  assert.throws(() => placement.planPlacementTest(inbox('a1'), [inbox('a2', { imap_enabled: false })], NOW.getTime()), /can receive/);
  assert.strictEqual(placement.planPlacementTest(inbox('a1'), [inbox('a2')], NOW.getTime()).length, 1);

  db = createFakeSupabase({
    campaigns: [campaign({ text_only_first_touch: true, insert_unsubscribe_header: true })],
    campaign_steps: [{ campaign_id: 'c1', workspace_id: WS, step_order: 1, variants: [{ id: 'v', subject: 'Hi {{first_name}}', body: '<p><b>Hello</b> {{company}}</p>' }] }],
    workspaces: [{ id: WS, physical_address: '' }],
  });
  const mail = await placementContent(db, { workspaceId: WS, baseUrl: 'https://sales.example.com', sender: inbox('a1'), toEmail: 'seed@x.com', campaignId: 'c1' });
  assert.strictEqual(mail.subject, 'Hi Alex');
  // a plain email whose unsubscribe link is a word goes as bare HTML, so the word can carry the link
  assert.strictEqual(mail.isHtml, true);
  assert.ok(mail.body.includes('Hello Acme') && !mail.body.includes('<b>'), mail.body);
  assert.match(mail.body, /<a href="[^"]*\/api\/email\/unsubscribe\?token=[^"]*">/);
  await assert.rejects(placementContent(db, { workspaceId: WS, baseUrl: 'x', sender: {}, toEmail: 'a@b.com', subject: '', text: '' }), /Write a subject/);
  console.log('ok  placement test limits, folders and content');
}

async function ramp() {
  const fresh = { daily_send_limit: 30, ...newInboxRampDefaults(NOW.toISOString()) };
  assert.strictEqual(computeEffectiveDailyLimit(fresh, NOW.getTime()), 5);
  assert.strictEqual(computeEffectiveDailyLimit(fresh, NOW.getTime() + 30 * 86_400_000), 30);
  console.log('ok  new inboxes start low and ramp up');
}

(async () => {
  await newLeadCap();
  await abWinner();
  await mailInput();
  await replyAndForward();
  await reminders();
  await placementTest();
  await ramp();
  console.log('All email control checks passed.');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
