/**
 * Microsoft (Outlook.com / Microsoft 365) inbox connection: lib/email/microsoft.ts, the XOAUTH2
 * changes in lib/email/smtp-imap.ts, buildInternalAccountRecord and the error classifier.
 * No network: Microsoft's token endpoint, Graph and the SMTP server are all stand-ins.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_microsoft_inbox.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

process.env.ENCRYPTION_KEY = 'c'.repeat(64);
process.env.MICROSOFT_CLIENT_ID = '11111111-2222-3333-4444-555555555555';
process.env.MICROSOFT_CLIENT_SECRET = 'test-secret';
process.env.MICROSOFT_REDIRECT_URI = 'https://sales.example.com/api/email/auth/callback/microsoft';
delete process.env.MICROSOFT_TENANT;
process.env.SMTP_CONNECTION_REUSE = 'off';

const root = path.resolve(__dirname, '..');
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};

let db;
const connectionEvents = [];
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/ops-telemetry.ts', {
  getOpsDb: () => db,
  extractProviderCode: () => null,
  recordSendAttempt: async () => {},
  recordJobEvent: async () => {},
  recordConnectionEvent: async (e) => connectionEvents.push(e),
});
mock('lib/email/audit-log.ts', { recordAuditLog: async () => {} });
mock('lib/email/reply-notifications.ts', { evaluateAndNotifyAccountError: async () => {} });
mock('lib/email/ssrf.ts', {
  assertSafeMailServerHost: async () => {},
  validateMailServerHost: async () => ({ safe: true }),
  mailTlsRejectUnauthorized: () => true,
});

// nodemailer: the MIME composer (streamTransport) stays real; network transports are stand-ins.
const realNodemailer = require('nodemailer');
const smtpCalls = [];
let smtpBehaviour = async () => ({ messageId: '<smtp-1@outlook.com>', accepted: ['lead@example.com'] });
const fakeNodemailer = {
  ...realNodemailer,
  createTransport(opts, ...rest) {
    if (opts && opts.streamTransport) return realNodemailer.createTransport(opts, ...rest);
    return {
      sendMail: async (mail) => {
        smtpCalls.push({ opts, mail });
        return smtpBehaviour(opts, mail);
      },
      close() {},
      verify: async () => true,
    };
  },
};
fakeNodemailer.default = fakeNodemailer;
require.cache[require.resolve('nodemailer')] = {
  id: require.resolve('nodemailer'),
  filename: require.resolve('nodemailer'),
  loaded: true,
  exports: fakeNodemailer,
};

const C = require(path.join(root, 'lib/email/crypto.ts'));
const M = require(path.join(root, 'lib/email/microsoft.ts'));
const S = require(path.join(root, 'lib/email/smtp-imap.ts'));
const D = require(path.join(root, 'lib/email/supabase-dispatch.ts'));
const T = require(path.join(root, 'lib/email/transport-resilience.ts'));

// ---- fake Microsoft endpoints ----
const httpCalls = [];
let tokenBehaviour;
let graphBehaviour = async () => ({ status: 202, body: '' });
const jsonResponse = (status, obj) => ({ ok: status >= 200 && status < 300, status, json: async () => obj });
M.__setMicrosoftFetchForTests(async (url, init) => {
  httpCalls.push({ url: String(url), init });
  if (String(url).startsWith('https://login.microsoftonline.com/')) {
    const params = Object.fromEntries(new URLSearchParams(init.body));
    return tokenBehaviour(params);
  }
  if (String(url) === 'https://graph.microsoft.com/v1.0/me/sendMail') {
    const r = await graphBehaviour(init);
    return { ok: r.status < 300, status: r.status, json: async () => r.json || {} };
  }
  throw new Error('unexpected URL ' + url);
});

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (claims) => `${b64url({ alg: 'none' })}.${b64url(claims)}.sig`;

const makeRow = (vault, extra = {}) => ({
  id: 'acc-1',
  workspace_id: 'ws-1',
  email: 'me@outlook.com',
  display_name: 'Me Person',
  provider: 'microsoft_oauth',
  credentials_encrypted: C.encryptCredentialVault(vault, 1),
  key_version: 1,
  smtp_host: 'smtp-mail.outlook.com',
  smtp_port: 587,
  imap_host: 'outlook.office365.com',
  imap_port: 993,
  is_active: true,
  status: 'connected',
  connection_status: 'connected',
  created_at: '2026-12-18T00:00:00Z',
  updated_at: '2026-12-18T00:00:00Z',
  ...extra,
});
const vaultOf = (row) => C.decryptCredentialVault(row.credentials_encrypted, row.key_version || 1);
const dbRow = () => db.tables.email_accounts.find((r) => r.id === 'acc-1');

let ok = 0;
const t = async (name, fn) => {
  smtpCalls.length = 0;
  httpCalls.length = 0;
  connectionEvents.length = 0;
  await fn();
  ok++;
  console.log('ok', name);
};

(async () => {
  await t('sign-in link asks for Outlook IMAP/SMTP, Graph Mail.Send and offline access on the common tenant', () => {
    const url = new URL(M.generateMicrosoftAuthUrl('state-123'));
    assert.strictEqual(url.origin + url.pathname, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    assert.strictEqual(url.searchParams.get('client_id'), process.env.MICROSOFT_CLIENT_ID);
    assert.strictEqual(url.searchParams.get('redirect_uri'), process.env.MICROSOFT_REDIRECT_URI);
    assert.strictEqual(url.searchParams.get('state'), 'state-123');
    assert.strictEqual(url.searchParams.get('response_type'), 'code');
    const scopes = url.searchParams.get('scope').split(' ');
    for (const s of ['offline_access', 'openid', 'email', 'https://outlook.office.com/IMAP.AccessAsUser.All', 'https://outlook.office.com/SMTP.Send', 'https://graph.microsoft.com/Mail.Send']) {
      assert.ok(scopes.includes(s), 'missing scope ' + s);
    }
  });

  await t('a bad MICROSOFT_TENANT value cannot change the sign-in path', () => {
    process.env.MICROSOFT_TENANT = '../evil?x=';
    assert.ok(M.generateMicrosoftAuthUrl('s').startsWith('https://login.microsoftonline.com/common/'));
    process.env.MICROSOFT_TENANT = 'consumers';
    assert.ok(M.generateMicrosoftAuthUrl('s').startsWith('https://login.microsoftonline.com/consumers/'));
    delete process.env.MICROSOFT_TENANT;
  });

  await t('id_token: personal tenant is personal, a work tenant is work, wrong app is refused', () => {
    const p = M.readMicrosoftIdentity(idToken({ aud: process.env.MICROSOFT_CLIENT_ID, tid: M.MSA_CONSUMER_TENANT_ID, preferred_username: 'Me@Outlook.com', name: 'Me' }), process.env.MICROSOFT_CLIENT_ID);
    assert.deepStrictEqual(p, { email: 'me@outlook.com', name: 'Me', tenantId: M.MSA_CONSUMER_TENANT_ID, accountKind: 'personal' });
    const w = M.readMicrosoftIdentity(idToken({ aud: process.env.MICROSOFT_CLIENT_ID, tid: 'abc', email: 'a@corp.com' }), process.env.MICROSOFT_CLIENT_ID);
    assert.strictEqual(w.accountKind, 'work');
    assert.throws(() => M.readMicrosoftIdentity(idToken({ aud: 'other-app', email: 'a@b.com' }), process.env.MICROSOFT_CLIENT_ID), /different app/);
    assert.throws(() => M.readMicrosoftIdentity(undefined, process.env.MICROSOFT_CLIENT_ID), /id_token/);
  });

  await t('code exchange posts the code with the Outlook scopes and reads the mailbox', async () => {
    tokenBehaviour = (p) => {
      assert.strictEqual(p.grant_type, 'authorization_code');
      assert.strictEqual(p.code, 'code-1');
      assert.strictEqual(p.client_secret, 'test-secret');
      assert.ok(p.scope.includes('https://outlook.office.com/SMTP.Send'));
      assert.ok(!p.scope.includes('graph.microsoft.com'), 'one resource per token request');
      return jsonResponse(200, {
        access_token: 'outlook-at-1', refresh_token: 'rt-1', expires_in: 3600,
        id_token: idToken({ aud: process.env.MICROSOFT_CLIENT_ID, tid: M.MSA_CONSUMER_TENANT_ID, email: 'me@outlook.com' }),
      });
    };
    const { tokens, identity } = await M.exchangeMicrosoftCode('code-1');
    assert.strictEqual(tokens.refresh_token, 'rt-1');
    assert.strictEqual(identity.email, 'me@outlook.com');
  });

  await t('a fresh token is reused; a token near expiry is refreshed and the rotated refresh token saved', async () => {
    const row = makeRow({ refresh_token: 'rt-1', access_token: 'at-fresh', expiry_date: Date.now() + 30 * 60_000, account_kind: 'personal' });
    db = createFakeSupabase({ email_accounts: [{ ...row }] });
    tokenBehaviour = () => { throw new Error('should not refresh'); };
    const a = await M.ensureFreshMicrosoftToken(row, 'outlook');
    assert.strictEqual(a.accessToken, 'at-fresh');
    assert.strictEqual(a.refreshed, false);

    const old = makeRow({ refresh_token: 'rt-1', access_token: 'at-old', expiry_date: Date.now() + 60_000, account_kind: 'personal' });
    db = createFakeSupabase({ email_accounts: [{ ...old }] });
    tokenBehaviour = (p) => {
      assert.strictEqual(p.grant_type, 'refresh_token');
      assert.strictEqual(p.refresh_token, 'rt-1');
      return jsonResponse(200, { access_token: 'at-new', refresh_token: 'rt-2', expires_in: 3600, scope: 'x' });
    };
    const b = await M.ensureFreshMicrosoftToken(old, 'outlook');
    assert.strictEqual(b.accessToken, 'at-new');
    const saved = vaultOf(dbRow());
    assert.strictEqual(saved.refresh_token, 'rt-2');
    assert.strictEqual(saved.access_token, 'at-new');
    assert.strictEqual(saved.account_kind, 'personal', 'other vault fields kept');
    assert.ok(dbRow().token_expires_at);
    assert.ok(!dbRow().credentials_encrypted.includes('rt-2'), 'stored encrypted');
  });

  await t('Graph and Outlook tokens are kept apart', async () => {
    const row = makeRow({ refresh_token: 'rt-1', access_token: 'outlook-at', expiry_date: Date.now() + 30 * 60_000 });
    db = createFakeSupabase({ email_accounts: [{ ...row }] });
    tokenBehaviour = (p) => {
      assert.strictEqual(p.scope, 'offline_access https://graph.microsoft.com/Mail.Send');
      return jsonResponse(200, { access_token: 'graph-at', expires_in: 3600 });
    };
    const g = await M.ensureFreshMicrosoftToken(row, 'graph');
    assert.strictEqual(g.accessToken, 'graph-at');
    const v = vaultOf(dbRow());
    assert.strictEqual(v.access_token, 'outlook-at');
    assert.strictEqual(v.graph_access_token, 'graph-at');
    assert.strictEqual(v.refresh_token, 'rt-1', 'refresh token kept when Microsoft sends none');
  });

  await t('a revoked sign-in pauses the inbox for reconnect and counts as an auth failure', async () => {
    const row = makeRow({ refresh_token: 'rt-dead', expiry_date: 0 });
    db = createFakeSupabase({ email_accounts: [{ ...row }] });
    tokenBehaviour = () => jsonResponse(400, { error: 'invalid_grant', error_description: 'AADSTS70000: The refresh token has expired.' });
    let caught;
    try { await M.ensureFreshMicrosoftToken(row, 'outlook'); } catch (e) { caught = e; }
    assert.ok(caught instanceof M.MicrosoftReconnectRequiredError);
    assert.strictEqual(T.classifyTransportError(caught), 'auth_permanent');
    assert.strictEqual(dbRow().connection_status, 'needs_reconnect');
    assert.strictEqual(dbRow().is_active, false);
    assert.ok(connectionEvents.some((e) => e.eventType === 'auth_revoked' && e.provider === 'microsoft_oauth'));
  });

  await t('a temporary token error does not pause the inbox', async () => {
    const row = makeRow({ refresh_token: 'rt-1', expiry_date: 0 });
    db = createFakeSupabase({ email_accounts: [{ ...row }] });
    tokenBehaviour = () => jsonResponse(503, { error: 'temporarily_unavailable' });
    await assert.rejects(M.ensureFreshMicrosoftToken(row, 'outlook'), /503/);
    assert.strictEqual(dbRow().connection_status, 'connected');
  });

  await t('the account record for a Microsoft inbox uses XOAUTH2 and the Outlook servers', () => {
    const rec = D.buildInternalAccountRecord(makeRow({ refresh_token: 'rt', account_kind: 'personal' }, { smtp_host: null, smtp_port: null, imap_host: null, imap_port: null }));
    assert.strictEqual(rec.auth_type, 'microsoft_oauth');
    assert.strictEqual(rec.smtp_host, 'smtp-mail.outlook.com');
    assert.strictEqual(rec.smtp_port, 587);
    assert.strictEqual(rec.imap_host, 'outlook.office365.com');
    assert.strictEqual(rec.smtp_password, null);
    const work = D.buildInternalAccountRecord(makeRow({ refresh_token: 'rt', account_kind: 'work' }, { smtp_host: null }));
    assert.strictEqual(work.smtp_host, 'smtp.office365.com');
    const google = D.buildInternalAccountRecord({ ...makeRow({ refresh_token: 'rt' }), provider: 'google_oauth' });
    assert.strictEqual(google.auth_type, 'oauth', 'Google inboxes unchanged');
  });

  await t('send over SMTP signs in with XOAUTH2 (no password) on port 587', async () => {
    const row = makeRow({ refresh_token: 'rt-1', access_token: 'outlook-at', expiry_date: Date.now() + 30 * 60_000, account_kind: 'personal' });
    db = createFakeSupabase({ email_accounts: [{ ...row }] });
    smtpBehaviour = async () => ({ messageId: '<m1@outlook.com>', accepted: ['lead@example.com'] });
    const rec = D.buildInternalAccountRecord(row);
    const res = await M.sendEmailViaMicrosoft(row, rec, {
      to: 'lead@example.com', subject: 'Hi', body: '<p>Hello</p>', isHtml: true,
      listUnsubscribe: '<https://sales.example.com/u/1>', listUnsubscribePost: 'List-Unsubscribe=One-Click',
    });
    assert.deepStrictEqual(res, { messageId: '<m1@outlook.com>', threadId: '<m1@outlook.com>', transport: 'smtp' });
    assert.strictEqual(smtpCalls.length, 1);
    const { opts, mail } = smtpCalls[0];
    assert.strictEqual(opts.host, 'smtp-mail.outlook.com');
    assert.strictEqual(opts.port, 587);
    assert.strictEqual(opts.secure, false);
    assert.strictEqual(opts.requireTLS, true);
    assert.deepStrictEqual(opts.auth, { type: 'OAuth2', user: 'me@outlook.com', accessToken: 'outlook-at' });
    assert.strictEqual(mail.headers['List-Unsubscribe'], '<https://sales.example.com/u/1>');
    assert.strictEqual(httpCalls.length, 0, 'no Graph call');
  });

  await t('SMTP turned off for the mailbox: the same email goes once through Graph, and later sends use Graph', async () => {
    const row = makeRow({ refresh_token: 'rt-1', access_token: 'outlook-at', expiry_date: Date.now() + 30 * 60_000, account_kind: 'personal' });
    db = createFakeSupabase({ email_accounts: [{ ...row }] });
    smtpBehaviour = async () => {
      const e = new Error('Invalid login: 535 5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled for the Mailbox.');
      e.code = 'EAUTH'; e.responseCode = 535; e.response = '535 5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled for the Mailbox.';
      throw e;
    };
    tokenBehaviour = (p) => {
      assert.ok(p.scope.includes('graph.microsoft.com/Mail.Send'));
      return jsonResponse(200, { access_token: 'graph-at', expires_in: 3600 });
    };
    let graphBody;
    graphBehaviour = async (init) => {
      assert.strictEqual(init.headers.Authorization, 'Bearer graph-at');
      assert.strictEqual(init.headers['Content-Type'], 'text/plain');
      graphBody = Buffer.from(init.body, 'base64').toString('utf8');
      return { status: 202 };
    };
    const rec = D.buildInternalAccountRecord(row);
    const res = await M.sendEmailViaMicrosoft(row, rec, {
      to: 'lead@example.com', subject: 'Follow up', body: '<p>Hello again</p>', isHtml: true,
      inReplyTo: '<first@outlook.com>', references: '<first@outlook.com>',
      listUnsubscribe: '<https://sales.example.com/u/1>', listUnsubscribePost: 'List-Unsubscribe=One-Click',
      replyTo: 'replies@example.com',
    });
    assert.strictEqual(res.transport, 'graph');
    assert.strictEqual(smtpCalls.length, 1, 'no SMTP retry when Microsoft says SMTP is disabled');
    const graphSends = httpCalls.filter((c) => c.url.includes('graph.microsoft.com'));
    assert.strictEqual(graphSends.length, 1, 'sent once');
    assert.ok(res.messageId && graphBody.includes(`Message-ID: ${res.messageId}`), 'our own Message-ID is in the MIME');
    assert.strictEqual(res.threadId, '<first@outlook.com>');
    for (const h of ['In-Reply-To: <first@outlook.com>', 'References: <first@outlook.com>', 'List-Unsubscribe: <https://sales.example.com/u/1>', 'List-Unsubscribe-Post: List-Unsubscribe=One-Click', 'Reply-To: replies@example.com', 'To: lead@example.com']) {
      assert.ok(graphBody.includes(h), 'missing header ' + h);
    }
    assert.ok(/From: "?Me Person"? <me@outlook.com>/.test(graphBody));
    assert.strictEqual(vaultOf(dbRow()).send_transport, 'graph');

    // Next send: straight to Graph (the row the dispatcher loads next has the saved vault).
    smtpCalls.length = 0;
    const next = { ...dbRow() };
    await M.sendEmailViaMicrosoft(next, D.buildInternalAccountRecord(next), { to: 'lead2@example.com', subject: 'S', body: 'b', isHtml: false });
    assert.strictEqual(smtpCalls.length, 0);
  });

  await t('an SMTP sign-in failure for another reason: one refresh and retry, then Graph', async () => {
    const row = makeRow({ refresh_token: 'rt-1', access_token: 'stale', expiry_date: Date.now() + 30 * 60_000 });
    db = createFakeSupabase({ email_accounts: [{ ...row }] });
    let n = 0;
    smtpBehaviour = async (opts) => {
      n++;
      if (n === 1) { assert.strictEqual(opts.auth.accessToken, 'stale'); const e = new Error('535 5.7.3 Authentication unsuccessful'); e.code = 'EAUTH'; e.responseCode = 535; throw e; }
      assert.strictEqual(opts.auth.accessToken, 'refreshed');
      return { messageId: '<ok@outlook.com>' };
    };
    tokenBehaviour = () => jsonResponse(200, { access_token: 'refreshed', expires_in: 3600 });
    const res = await M.sendEmailViaMicrosoft(row, D.buildInternalAccountRecord(row), { to: 'x@example.com', subject: 's', body: 'b' });
    assert.strictEqual(res.transport, 'smtp');
    assert.strictEqual(n, 2);
  });

  await t('a recipient rejection over SMTP is not retried through Graph (no double send)', async () => {
    const row = makeRow({ refresh_token: 'rt-1', access_token: 'at', expiry_date: Date.now() + 30 * 60_000 });
    db = createFakeSupabase({ email_accounts: [{ ...row }] });
    smtpBehaviour = async () => { const e = new Error('550 5.1.1 User unknown'); e.responseCode = 550; throw e; };
    await assert.rejects(M.sendEmailViaMicrosoft(row, D.buildInternalAccountRecord(row), { to: 'x@example.com', subject: 's', body: 'b' }), /550/);
    assert.strictEqual(httpCalls.length, 0);
  });

  await t('Graph 401 refreshes the Graph token once; other Graph errors surface', async () => {
    const row = makeRow({ refresh_token: 'rt-1', graph_access_token: 'g-old', graph_expiry_date: Date.now() + 30 * 60_000, send_transport: 'graph' });
    db = createFakeSupabase({ email_accounts: [{ ...row }] });
    let g = 0;
    graphBehaviour = async (init) => {
      g++;
      if (g === 1) { assert.strictEqual(init.headers.Authorization, 'Bearer g-old'); return { status: 401, json: { error: { code: 'InvalidAuthenticationToken' } } }; }
      assert.strictEqual(init.headers.Authorization, 'Bearer g-new');
      return { status: 202 };
    };
    tokenBehaviour = () => jsonResponse(200, { access_token: 'g-new', expires_in: 3600 });
    await M.sendEmailViaMicrosoft(row, D.buildInternalAccountRecord(row), { to: 'x@example.com', subject: 's', body: 'b' });
    assert.strictEqual(g, 2);

    const row2 = makeRow({ refresh_token: 'rt-1', graph_access_token: 'g', graph_expiry_date: Date.now() + 30 * 60_000, send_transport: 'graph' });
    db = createFakeSupabase({ email_accounts: [{ ...row2 }] });
    graphBehaviour = async () => ({ status: 429, json: { error: { code: 'ApplicationThrottled', message: 'Too many requests' } } });
    let err;
    try { await M.sendEmailViaMicrosoft(row2, D.buildInternalAccountRecord(row2), { to: 'x@example.com', subject: 's', body: 'b' }); } catch (e) { err = e; }
    assert.ok(err instanceof M.GraphSendError);
    assert.strictEqual(T.classifyTransportError(err), 'transient');
  });

  await t('Microsoft sending-limit and blocked-account answers never mark the lead as bounced', () => {
    const quota = Object.assign(new Error('554 5.2.0 STOREDRV.Submission.Exception:SubmissionQuotaExceededException; Failed to process message due to a permanent exception'), { responseCode: 554 });
    assert.strictEqual(T.classifyTransportError(quota), 'transient');
    const spam = Object.assign(new Error('554 5.2.0 STOREDRV.Submission.Exception:OutboundSpamException; WASCL UserAction verdict is not None'), { responseCode: 554 });
    assert.strictEqual(T.classifyTransportError(spam), 'auth_permanent');
    const unknownUser = Object.assign(new Error('550 5.1.1 User unknown'), { responseCode: 550 });
    assert.strictEqual(T.classifyTransportError(unknownUser), 'hard_bounce_5xx', 'real bounces unchanged');
  });

  await t('password inboxes still sign in with their password', async () => {
    smtpBehaviour = async () => ({ messageId: '<p@x.com>' });
    await S.sendEmailViaSmtp({
      account: { email: 'a@x.com', name: 'A', auth_type: 'custom_imap_smtp', smtp_host: 'mail.x.com', smtp_port: 465, smtp_user: 'a@x.com', smtp_password: 'pw', access_token: 'ignored' },
      to: 'b@y.com', subject: 's', body: 'b',
    });
    assert.deepStrictEqual(smtpCalls[0].opts.auth, { user: 'a@x.com', pass: 'pw' });
  });

  await t('IMAP client for a Microsoft inbox uses the access token', () => {
    const c = S.createSafeImapClient({ host: 'outlook.office365.com', port: 993, user: 'me@outlook.com', accessToken: 'imap-at' });
    assert.deepStrictEqual(c.options.auth, { user: 'me@outlook.com', accessToken: 'imap-at' });
    const p = S.createSafeImapClient({ host: 'imap.x.com', port: 993, user: 'a@x.com', pass: 'pw' });
    assert.deepStrictEqual(p.options.auth, { user: 'a@x.com', pass: 'pw' });
  });

  console.log(`\n${ok} checks passed`);
  process.exit(0);
})().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
