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
