/**
 * Workspace API keys (lib/email/api-keys.ts, /api/email/api-keys, /api/v1/leads, migration 071).
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_api_keys.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');
const root = path.resolve(__dirname, '..');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');

let db;
let role = 'owner';
let planAllows = true;
const audit = [];
const mock = (rel, exports) => {
  const file = require.resolve(path.join(root, rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...(require.cache[file]?.exports || {}), ...exports } };
};
const { NextResponse, NextRequest } = require('next/server');
mock('lib/email/supabase/admin.ts', { createAdminClient: () => db });
mock('lib/email/supabase/server.ts', { getSessionUser: async () => ({ supabase: db, user: { id: 'u1', email: 'owner@x.com' } }) });
mock('lib/email/workspace.ts', {
  getActiveWorkspace: async () => ({ id: 'ws1' }),
  handleWorkspaceError: () => null,
  requireWorkspaceRole: async (_s, _w, _u, roles) =>
    roles.includes(role)
      ? { authorized: true }
      : { authorized: false, response: NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 }) },
});
mock('lib/email/billing/quotas.ts', {
  requirePlanFeature: async () => (planAllows ? null : NextResponse.json({ success: false, code: 'FEATURE_NOT_IN_PLAN' }, { status: 403 })),
});
mock('lib/email/rate-limit.ts', { enforcePersistentRateLimit: async () => null, enforceRateLimit: () => null });
mock('lib/email/workspace-audit.ts', { recordWorkspaceAuditLog: async (p) => { audit.push(p); } });
mock('lib/email/quotas.ts', {
  enforceLeadQuotaBeforeInsert: async (_w, emails) => ({ allowed: true, attempted_new_leads: emails.length, existing_leads: 0, current_leads: 0, max_leads: -1, remaining_leads: 1e9 }),
  getWorkspaceLeadQuotaStatus: async () => ({ current_leads: 1, max_leads: -1, remaining_leads: 1e9 }),
});
mock('lib/email/suppression.ts', { findActiveSuppressions: async (_c, _w, keys) => (keys.includes('blocked.com') ? [{ value: 'blocked.com' }] : []) });
mock('lib/email/lead-import-lock.ts', {
  acquireLeadImportLock: async () => ({ acquired: true, token: 't', key: 'k' }),
  releaseLeadImportLock: async () => {},
  leadImportMayProceed: () => true,
  LEAD_IMPORT_BUSY_MESSAGE: 'busy',
});

const K = require(path.join(root, 'lib/email/api-keys.ts'));
const keysRoute = require(path.join(root, 'app/api/email/api-keys/route.ts'));
const v1 = require(path.join(root, 'app/api/v1/leads/route.ts'));

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };
const json = (url, method, body, headers = {}) =>
  new NextRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
// Real key ids are uuids; the fake database makes other ids, so give new keys one.
const withUuids = (d) => {
  const from = d.from.bind(d);
  d.from = (n) => {
    const b = from(n);
    if (n === 'workspace_api_keys') {
      const insert = b.insert.bind(b);
      b.insert = (p) => insert(Array.isArray(p) ? p.map((x) => ({ id: crypto.randomUUID(), ...x })) : { id: crypto.randomUUID(), ...p });
    }
    return b;
  };
  return d;
};
const fresh = () => {
  db = withUuids(createFakeSupabase({ workspace_api_keys: [], leads: [], global_blocklist: [] }));
  audit.length = 0;
  role = 'owner';
  planAllows = true;
};

(async () => {
  await t('a new key is random, starts sp_live_ and only its hash and prefix are kept', () => {
    const a = K.generateApiKey();
    const b = K.generateApiKey();
    assert.notStrictEqual(a.key, b.key);
    assert.ok(K.looksLikeApiKey(a.key), a.key);
    assert.match(a.prefix, /^sp_live_[A-Za-z0-9_-]{6}$/);
    assert.ok(a.key.startsWith(a.prefix));
    assert.strictEqual(a.hash, crypto.createHash('sha256').update(a.key).digest('hex'));
    assert.ok(!K.looksLikeApiKey('sp_live_short'));
    assert.ok(!K.looksLikeApiKey(a.key + 'x'));
  });

  await t('name and permission checks', () => {
    assert.deepStrictEqual(K.validateApiKeyInput({ name: ' Zapier ' }), { ok: true, value: { name: 'Zapier', scopes: ['leads:read', 'leads:write'] } });
    assert.deepStrictEqual(K.validateApiKeyInput({ name: 'x', scopes: ['leads:write', 'leads:read', 'leads:read'] }).value.scopes, ['leads:read', 'leads:write']);
    assert.strictEqual(K.validateApiKeyInput({ name: '' }).ok, false);
    assert.strictEqual(K.validateApiKeyInput({ name: 'x'.repeat(81) }).ok, false);
    assert.strictEqual(K.validateApiKeyInput({ name: 'x', scopes: [] }).ok, false);
    assert.strictEqual(K.validateApiKeyInput({ name: 'x', scopes: ['admin'] }).ok, false);
  });

  let fullKey;
  let keyId;
  await t('an owner creates a key: shown once, stored as a hash, logged', async () => {
    fresh();
    const res = await keysRoute.POST(json('http://l/api/email/api-keys', 'POST', { name: 'Zapier', scopes: ['leads:write'] }));
    const body = await res.json();
    assert.strictEqual(res.status, 201, JSON.stringify(body));
    fullKey = body.key;
    keyId = body.api_key.id;
    assert.ok(K.looksLikeApiKey(fullKey));
    const row = db.tables.workspace_api_keys[0];
    assert.strictEqual(row.key_hash, K.hashApiKey(fullKey));
    assert.ok(!JSON.stringify(row).includes(fullKey), 'the full key is not stored');
    assert.deepStrictEqual(row.scopes, ['leads:write']);
    assert.strictEqual(body.api_key.key_hash, undefined, 'the hash is never sent');
    assert.strictEqual(audit[0].activityType, 'api_key.created');
    assert.strictEqual(audit[0].apiKeyId, keyId);
    assert.ok(!JSON.stringify(audit).includes(fullKey), 'the key is not in the audit log');

    const list = await (await keysRoute.GET(json('http://l/api/email/api-keys', 'GET'))).json();
    assert.strictEqual(list.keys.length, 1);
    assert.strictEqual(list.keys[0].key_hash, undefined);
    assert.ok(!JSON.stringify(list).includes(fullKey), 'listing never shows the full key');
  });

  await t('members and workspaces without the plan can\'t manage keys', async () => {
    role = 'member';
    assert.strictEqual((await keysRoute.POST(json('http://l/api/email/api-keys', 'POST', { name: 'x' }))).status, 403);
    assert.strictEqual((await keysRoute.GET(json('http://l/api/email/api-keys', 'GET'))).status, 403);
    role = 'owner';
    planAllows = false;
    assert.strictEqual((await keysRoute.POST(json('http://l/api/email/api-keys', 'POST', { name: 'x' }))).status, 403);
    planAllows = true;
  });

  await t('a workspace can hold 10 active keys', async () => {
    for (let i = 0; i < 9; i++) {
      assert.strictEqual((await keysRoute.POST(json('http://l/api/email/api-keys', 'POST', { name: `k${i}` }))).status, 201);
    }
    const res = await keysRoute.POST(json('http://l/api/email/api-keys', 'POST', { name: 'eleventh' }));
    assert.strictEqual(res.status, 409);
    assert.match((await res.json()).error, /10 active keys/);
  });

  const auth = (key) => ({ authorization: `Bearer ${key}` });

  await t('the v1 endpoint adds leads with a key, skipping blocked and bad emails', async () => {
    const res = await v1.POST(json('http://l/api/v1/leads', 'POST', {
      leads: [
        { email: 'Ava@Example.com', first_name: 'Ava', phone: 5551234 },
        { email: 'x@blocked.com' },
        { email: 'not-an-email' },
      ],
    }, auth(fullKey)));
    const body = await res.json();
    assert.strictEqual(res.status, 200, JSON.stringify(body));
    assert.strictEqual(body.created, 1);
    assert.strictEqual(body.skipped_blocked, 1);
    assert.strictEqual(body.invalid, 1);
    const ava = db.tables.leads.find((l) => l.email === 'ava@example.com');
    assert.ok(ava && ava.workspace_id === 'ws1' && ava.first_name === 'Ava');
    assert.strictEqual(ava.phone, '5551234', 'a number field is kept as text');
    const logged = audit.find((a) => a.activityType === 'api.leads_imported');
    assert.strictEqual(logged.apiKeyId, keyId);
    assert.ok(db.tables.workspace_api_keys.find((k) => k.id === keyId).last_used_at, 'last used is recorded');
  });

  await t('one lead can be sent on its own; a body with no email is refused', async () => {
    const res = await v1.POST(json('http://l/api/v1/leads', 'POST', { email: 'solo@example.com' }, auth(fullKey)));
    assert.strictEqual(res.status, 200);
    assert.ok(db.tables.leads.find((l) => l.email === 'solo@example.com'));
    assert.strictEqual((await v1.POST(json('http://l/api/v1/leads', 'POST', { name: 'x' }, auth(fullKey)))).status, 400);
    const many = Array.from({ length: 1001 }, (_, i) => ({ email: `p${i}@example.com` }));
    assert.strictEqual((await v1.POST(json('http://l/api/v1/leads', 'POST', { leads: many }, auth(fullKey)))).status, 400);
  });

  await t('missing, malformed and unknown keys get 401', async () => {
    assert.strictEqual((await v1.POST(json('http://l/api/v1/leads', 'POST', { email: 'a@b.co' }))).status, 401);
    assert.strictEqual((await v1.POST(json('http://l/api/v1/leads', 'POST', { email: 'a@b.co' }, auth('hello')))).status, 401);
    assert.strictEqual((await v1.POST(json('http://l/api/v1/leads', 'POST', { email: 'a@b.co' }, auth(K.generateApiKey().key)))).status, 401);
  });

  await t('a key without the read permission can\'t list leads', async () => {
    const res = await v1.GET(json('http://l/api/v1/leads', 'GET', undefined, auth(fullKey)));
    assert.strictEqual(res.status, 403);
  });

  await t('a read key lists only its own workspace\'s leads', async () => {
    db.tables.leads.push({ id: 'other', workspace_id: 'ws2', email: 'other@ws2.com', created_at: '2026-01-01T00:00:00Z' });
    const made = await (await keysRoute.POST(json('http://l/api/email/api-keys', 'POST', { name: 'reader', scopes: ['leads:read'] }))).json();
    assert.ok(made.success === false && /10 active keys/.test(made.error), 'still at the limit');
    // Revoke one to make room.
    const firstOther = db.tables.workspace_api_keys.find((k) => k.id !== keyId && !k.revoked_at);
    assert.strictEqual((await keysRoute.DELETE(json(`http://l/api/email/api-keys?id=${firstOther.id}`, 'DELETE'))).status, 200);
    const reader = await (await keysRoute.POST(json('http://l/api/email/api-keys', 'POST', { name: 'reader', scopes: ['leads:read'] }))).json();
    assert.strictEqual(reader.success, true);
    const res = await v1.GET(json('http://l/api/v1/leads?limit=10', 'GET', undefined, auth(reader.key)));
    const body = await res.json();
    assert.strictEqual(res.status, 200, JSON.stringify(body));
    assert.ok(body.data.length >= 2);
    assert.ok(body.data.every((l) => l.email !== 'other@ws2.com'), 'no lead from another workspace');
    const one = await (await v1.GET(json('http://l/api/v1/leads?email=AVA@example.com', 'GET', undefined, auth(reader.key)))).json();
    assert.deepStrictEqual(one.data.map((l) => l.email), ['ava@example.com']);
    // Writing needs the write permission.
    assert.strictEqual((await v1.POST(json('http://l/api/v1/leads', 'POST', { email: 'z@example.com' }, auth(reader.key)))).status, 403);
  });

  await t('a revoked key stops working at once; revoking twice is 404', async () => {
    const res = await keysRoute.DELETE(json(`http://l/api/email/api-keys?id=${keyId}`, 'DELETE'));
    assert.strictEqual(res.status, 200);
    assert.ok(audit.find((a) => a.activityType === 'api_key.revoked' && a.apiKeyId === keyId));
    assert.strictEqual((await v1.POST(json('http://l/api/v1/leads', 'POST', { email: 'late@example.com' }, auth(fullKey)))).status, 401);
    assert.strictEqual((await keysRoute.DELETE(json(`http://l/api/email/api-keys?id=${keyId}`, 'DELETE'))).status, 404);
    assert.strictEqual((await keysRoute.DELETE(json('http://l/api/email/api-keys?id=nope', 'DELETE'))).status, 400);
  });

  await t('a key from another workspace can\'t be revoked here', async () => {
    db.tables.workspace_api_keys.push({ id: '11111111-1111-4111-8111-111111111111', workspace_id: 'ws2', name: 'theirs', key_prefix: 'sp_live_aaaaaa', key_hash: 'f'.repeat(64), scopes: ['leads:read'], revoked_at: null });
    assert.strictEqual((await keysRoute.DELETE(json('http://l/api/email/api-keys?id=11111111-1111-4111-8111-111111111111', 'DELETE'))).status, 404);
    assert.strictEqual(db.tables.workspace_api_keys.find((k) => k.workspace_id === 'ws2').revoked_at, null);
  });

  await t('the plan check also applies to API calls', async () => {
    fresh();
    const made = await K.createApiKey(db, { workspaceId: 'ws1', userId: 'u1', name: 'x', scopes: ['leads:read'] });
    planAllows = false;
    assert.strictEqual((await v1.GET(json('http://l/api/v1/leads', 'GET', undefined, auth(made.key)))).status, 403);
  });

  await t('before migration 071 the routes say a database update is needed', async () => {
    const missing = { message: 'relation "public.workspace_api_keys" does not exist', code: '42P01' };
    db = createFakeSupabase({ leads: [] });
    const realFrom = db.from.bind(db);
    db.from = (name) => (name === 'workspace_api_keys'
      ? { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: null, error: missing }) }), maybeSingle: async () => ({ data: null, error: missing }) }) }) }
      : realFrom(name));
    planAllows = true;
    const list = await (await keysRoute.GET(json('http://l/api/email/api-keys', 'GET'))).json();
    assert.strictEqual(list.available, false);
    assert.strictEqual((await keysRoute.POST(json('http://l/api/email/api-keys', 'POST', { name: 'x' }))).status, 409);
    assert.strictEqual((await v1.GET(json('http://l/api/v1/leads', 'GET', undefined, auth(K.generateApiKey().key)))).status, 503);
  });

  console.log(`${ok}/14 API key checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
