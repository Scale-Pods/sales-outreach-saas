/**
 * The email session cookie cannot be read by page scripts, and two-step sign-in still works through
 * its server route. Uses the real Supabase library against a stand-in sign-in service.
 * Run: npm test -- session_cookie
 */
process.env.SUPABASE_URL = 'https://fake.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
require('tsx/cjs');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');

const jar = new Map();
const written = [];
const headersFile = require.resolve('next/headers', { paths: [root] });
require.cache[headersFile] = { id: headersFile, filename: headersFile, loaded: true, exports: {
  cookies: async () => ({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name, value, options) => { written.push({ name, value, options }); if (value) jar.set(name, value); else jar.delete(name); },
    delete: (name) => jar.delete(name),
  }),
  headers: async () => new Headers(),
} };
let allowed = true;
const rateFile = require.resolve(path.join(root, 'lib/email/rate-limit.ts'));
require.cache[rateFile] = { id: rateFile, filename: rateFile, loaded: true, exports: {
  enforcePersistentRateLimit: async () => (allowed ? null : new Response('{"success":false,"error":"slow down"}', { status: 429 })),
} };

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const later = Math.floor(Date.now() / 1000) + 3600;
const jwt = (aal) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', email: 'ops@acme.com', aal, exp: later, session_id: 's1' })}.sig`;
let factors = [{ id: 'old', factor_type: 'totp', status: 'unverified' }];
const user = () => ({ id: 'u1', email: 'ops@acme.com', aud: 'authenticated', app_metadata: {}, user_metadata: {}, factors });
const session = (aal) => ({ access_token: jwt(aal), refresh_token: `r-${aal}`, token_type: 'bearer', expires_in: 3600, expires_at: later, user: user() });
const calls = [];
global.fetch = async (url, init = {}) => {
  const p = new URL(String(url)).pathname.replace('/auth/v1', '');
  const method = init.method || 'GET';
  calls.push(`${method} ${p}`);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (p === '/user') return json(user());
  if (method === 'POST' && p === '/factors') { factors.push({ id: 'new', factor_type: 'totp', status: 'unverified' }); return json({ id: 'new', type: 'totp', totp: { qr_code: '<svg/>', secret: 'ABC', uri: 'otpauth://x' } }); }
  if (method === 'DELETE') { const id = p.split('/').pop(); factors = factors.filter((f) => f.id !== id); return json({ id }); }
  if (p.endsWith('/challenge')) return json({ id: 'ch1', type: 'totp', expires_at: later });
  if (p.endsWith('/verify')) {
    if (JSON.parse(init.body).code !== '123456') return json({ code: 422, msg: 'Invalid TOTP code entered', message: 'Invalid TOTP code entered' }, 422);
    factors = factors.map((f) => ({ ...f, status: 'verified' }));
    return json(session('aal2'));
  }
  return json({ message: `unexpected ${method} ${p}` }, 500);
};

const cookieName = 'sb-fake-auth-token';
jar.set(cookieName, 'base64-' + b64(session('aal1')));
const { sessionCookieOptions } = require(path.join(root, 'lib/email/supabase/session-cookie.ts'));
const { NextRequest } = require(require.resolve('next/server', { paths: [root] }));
const { POST } = require(path.join(root, 'app/api/email/account/mfa/route.ts'));
const post = async (body) => {
  const res = await POST(new NextRequest('https://sales.example/api/email/account/mfa', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));
  return { status: res.status, body: await res.json() };
};

(async () => {
  const opts = sessionCookieOptions({ domain: '.example.com', maxAge: 10, httpOnly: false });
  assert.strictEqual(opts.httpOnly, true);
  assert.strictEqual(opts.domain, undefined);
  assert.deepStrictEqual([opts.path, opts.sameSite, opts.maxAge], ['/', 'lax', 10]);
  console.log('ok the session cookie is written so page scripts cannot read it');

  const files = (dir) => fs.readdirSync(path.join(root, dir), { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f}`);
  const all = ['app', 'lib', 'components'].flatMap(files).concat('proxy.ts');
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const writers = all.filter((f) => /createServerClient\(/.test(read(f)));
  assert.ok(writers.length >= 4, writers.join(', '));
  for (const f of writers) assert.ok(read(f).includes('sessionCookieOptions('), `${f} writes the session cookie its own way`);
  console.log(`ok all ${writers.length} places that write it use the one rule`);
  const browser = all.filter((f) => read(f).includes("lib/email/supabase/client'"));
  assert.deepStrictEqual(browser, ['lib/support/upload-client.ts']);
  console.log('ok no screen reads a session in the browser');

  let r = await post({ action: 'factors' });
  assert.deepStrictEqual([r.status, r.body.factors], [200, []]);
  r = await post({ action: 'enroll', label: 'ops' });
  assert.strictEqual(r.body.enrollment.id, 'new');
  assert.ok(calls.includes('DELETE /factors/old'), calls.join(', '));
  console.log('ok set-up removes an unfinished earlier one and returns the code to scan');

  written.length = 0;
  r = await post({ action: 'verify', factorId: 'new', code: '000000' });
  assert.strictEqual(r.status, 400);
  assert.match(r.body.error, /Invalid TOTP/);
  r = await post({ action: 'verify', factorId: 'new', code: '123456' });
  assert.deepStrictEqual([r.status, r.body.success], [200, true]);
  const saved = written.filter((w) => w.name === cookieName && w.value).pop();
  assert.ok(saved, 'a new session cookie is written');
  assert.strictEqual(saved.options.httpOnly, true);
  const stored = JSON.parse(Buffer.from(saved.value.replace('base64-', ''), 'base64url').toString());
  assert.strictEqual(JSON.parse(Buffer.from(stored.access_token.split('.')[1], 'base64url').toString()).aal, 'aal2');
  console.log('ok a right code raises the session to two-step level; a wrong one does not');

  r = await post({ action: 'factors' });
  assert.deepStrictEqual(r.body.factors.map((f) => f.id), ['new']);
  r = await post({ action: 'remove', factorId: 'new' });
  assert.strictEqual(r.body.success, true);
  r = await post({ action: 'factors' });
  assert.deepStrictEqual(r.body.factors, []);
  console.log('ok it can be removed again');

  r = await post({ action: 'verify', factorId: 'new', code: '12' });
  assert.strictEqual(r.status, 400);
  allowed = false;
  r = await post({ action: 'verify', factorId: 'new', code: '123456' });
  assert.strictEqual(r.status, 429);
  allowed = true;
  jar.clear();
  r = await post({ action: 'factors' });
  assert.strictEqual(r.status, 401);
  console.log('ok bad input, too many tries and signed-out callers are refused');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1); });
