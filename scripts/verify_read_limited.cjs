/** Sheet import body cap. Run: node scripts/verify_read_limited.cjs */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { readTextWithLimit } = require(path.join(__dirname, '..', 'lib/email/read-limited.ts'));
const streamOf = (n, chunk = 1000) => new ReadableStream({
  start(c) { let sent = 0; while (sent < n) { const k = Math.min(chunk, n - sent); c.enqueue(new Uint8Array(k).fill(97)); sent += k; } c.close(); },
});
let passed = 0;
(async () => {
  const small = await readTextWithLimit(new Response(streamOf(5000)), 10_000);
  assert.ok(small.ok && small.text.length === 5000); passed++;
  const big = await readTextWithLimit(new Response(streamOf(50_000)), 10_000);
  assert.strictEqual(big.ok, false); passed++;
  const declared = await readTextWithLimit(new Response('x', { headers: { 'content-length': '999999' } }), 10_000);
  assert.strictEqual(declared.ok, false); passed++;
  const utf = await readTextWithLimit(new Response('naïve,é'), 100);
  assert.strictEqual(utf.ok && utf.text, 'naïve,é'); passed++;
  console.log(`${passed}/4 passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });

// readBoundedJson: a chunked body with no Content-Length is stopped at the cap
(async () => {
  const { readBoundedJson } = require(path.join(__dirname, '..', 'lib/email/security.ts'));
  let pulled = 0;
  const body = new ReadableStream({
    pull(c) { pulled += 1000; if (pulled > 200_000) { c.close(); return; } c.enqueue(new Uint8Array(1000).fill(32)); },
  });
  const req = new Request('https://a.example.com/x', { method: 'POST', body, duplex: 'half' });
  const r = await readBoundedJson(req, { maxBytes: 4096 });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.response.status, 413);
  assert.ok(pulled < 20_000, `stopped early (read ${pulled} bytes)`);
  const ok = await readBoundedJson(new Request('https://a.example.com/x', { method: 'POST', body: '{"a":1}' }), { maxBytes: 4096 });
  assert.ok(ok.ok && ok.data.a === 1);
  console.log('bounded-json 1/1 passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });

// rate-limit IP: platform headers win over a client-supplied x-forwarded-for
(() => {
  const { clientIpForRateLimit } = require(path.join(__dirname, '..', 'lib/email/rate-limit.ts'));
  const h = (o) => new Headers(o);
  assert.strictEqual(clientIpForRateLimit(h({ 'x-forwarded-for': '6.6.6.6, 1.2.3.4', 'x-vercel-forwarded-for': '1.2.3.4' })), '1.2.3.4');
  assert.strictEqual(clientIpForRateLimit(h({ 'x-forwarded-for': '6.6.6.6', 'x-real-ip': '1.2.3.4' })), '1.2.3.4');
  assert.strictEqual(clientIpForRateLimit(h({ 'x-forwarded-for': '9.9.9.9' })), '9.9.9.9');
  console.log('client-ip 1/1 passed');
})();
