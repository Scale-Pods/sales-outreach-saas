/**
 * Parts of a page that ask for the same thing at once share one request; later asks fetch again.
 * Run: npm test -- shared_requests
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
let calls = 0;
let release = [];
global.fetch = () => new Promise((resolve) => { const n = ++calls; release.push(() => resolve({ ok: true, json: async () => ({ success: true, n }) })); });
const { cachedFetchJson } = require(path.resolve(__dirname, '..', 'lib/email/client-cache.ts'));
const realNow = Date.now;
let offset = 0;
Date.now = () => realNow() + offset;
const done = () => { release.splice(0).forEach((r) => r()); };

(async () => {
  let a = cachedFetchJson('/x', { ttlMs: 0 });
  let b = cachedFetchJson('/x', { ttlMs: 0 });
  done();
  assert.deepStrictEqual([(await a).n, (await b).n, calls], [1, 1, 1]);
  console.log('ok two asks at once, one request');
  a = cachedFetchJson('/x', { ttlMs: 0 });
  done();
  assert.strictEqual((await a).n, 2);
  console.log('ok asking again afterwards fetches again');
  a = cachedFetchJson('/x', { ttlMs: 0 });
  offset += 5_000;
  b = cachedFetchJson('/x', { ttlMs: 0 });
  done();
  assert.deepStrictEqual([(await a).n, (await b).n], [3, 4]);
  console.log('ok a slow old request is not handed to a much later ask (something may have changed)');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1); });
