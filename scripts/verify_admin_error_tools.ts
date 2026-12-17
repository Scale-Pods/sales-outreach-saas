/**
 * Error tools for the developer console: readable handler errors, stale-build recovery, resolving errors.
 * Run: npx tsx scripts/verify_admin_error_tools.ts
 */
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import { describeError } from '../lib/email/admin/error-message';
import { isStaleBuildError, reloadOnceForStaleBuild } from '../lib/email/client-telemetry';
import { isResolvedError, resolvedMetadata, setErrorsResolved } from '../lib/email/admin/error-resolution';

const WS = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

async function main() {
  // 1. describeError: the Razorpay SDK rejects with a plain object, which used to print "[object Object]".
  const rzp = { statusCode: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist', field: 'id' } };
  const msg = describeError(rzp, 'Admin handler failed');
  assert.match(msg, /Razorpay: The id provided does not exist/);
  assert.match(msg, /field: id/);
  assert.match(msg, /HTTP 400/);
  assert.equal(describeError(new Error('boom'), 'x'), 'boom');
  assert.match(describeError({ message: 'permission denied', code: '42501', hint: 'check RLS' }, 'x'), /permission denied/);
  assert.equal(describeError({ error: 'plain' }, 'x'), 'plain');
  assert.equal(describeError(undefined, 'fallback'), 'fallback');
  assert.notEqual(describeError({ weird: 1 }, 'x'), '[object Object]');

  // 2. Stale build detection.
  for (const m of ['Failed to load chunk /_next/static/chunks/abc.js', 'Loading chunk 12 failed.', 'i is not a function', 'Failed to fetch dynamically imported module: x']) {
    assert.ok(isStaleBuildError({ message: m }), m);
  }
  assert.ok(isStaleBuildError({ name: 'ChunkLoadError', message: '' }));
  for (const m of ['user.map is not a function', 'Cannot read properties of undefined', 'Network error']) {
    assert.ok(!isStaleBuildError({ message: m }), m);
  }

  // 3. Reload once, then stop.
  let reloads = 0;
  const store = new Map<string, string>();
  (globalThis as any).window = {
    location: { pathname: '/dashboard/email', reload: () => { reloads++; } },
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
  };
  assert.equal(reloadOnceForStaleBuild({ message: 'Failed to load chunk x' }), true);
  assert.equal(reloadOnceForStaleBuild({ message: 'Failed to load chunk x' }), false, 'no second reload within a minute');
  assert.equal(reloadOnceForStaleBuild({ message: 'real bug' }), false);
  assert.equal(reloads, 1);
  (globalThis as any).window.sessionStorage = { getItem: () => { throw new Error('blocked'); }, setItem: () => {} };
  assert.equal(reloadOnceForStaleBuild({ message: 'Failed to load chunk x' }), false, 'no storage means no reload, so no loop');
  assert.equal(reloads, 1);
  delete (globalThis as any).window;

  // 4. Resolving errors.
  const meta = resolvedMetadata({ stack: 's', boundary: 'b' }, true, 'dev@scalepods.test', '2026-12-17T10:00:00Z', ' fixed ');
  assert.equal(meta.resolved_by, 'dev@scalepods.test');
  assert.equal(meta.resolved_note, 'fixed');
  assert.equal(meta.stack, 's', 'keeps the rest of the metadata');
  assert.ok(isResolvedError({ id: 'x', metadata: meta }));
  const reopened = resolvedMetadata(meta, false, 'x', 'y');
  assert.ok(!isResolvedError({ id: 'x', metadata: reopened }));
  assert.equal(reopened.stack, 's');

  const E1 = 'aaaaaaaa-0000-4000-8000-000000000001';
  const E2 = 'aaaaaaaa-0000-4000-8000-000000000002';
  const E3 = 'aaaaaaaa-0000-4000-8000-000000000003';
  const ops = createFakeSupabase({
    error_events: [
      { id: E1, workspace_id: WS, message: 'i is not a function', metadata: { boundary: 'dashboard' } },
      { id: E2, workspace_id: WS, message: 'Failed to load chunk', metadata: null },
      { id: E3, workspace_id: OTHER, message: 'other', metadata: {} },
    ],
  });
  const now = new Date('2026-12-17T10:00:00Z');
  const r = await setErrorsResolved(ops, WS, [E1, E2, E3, E1], true, 'dev@scalepods.test', { now });
  assert.deepEqual(r.changed.sort(), [E1, E2]);
  assert.deepEqual(r.missing, [E3], 'another workspace is never touched');
  const rows = (await ops.from('error_events').select('*')).data;
  assert.ok(isResolvedError(rows.find((x: any) => x.id === E1)));
  assert.equal(rows.find((x: any) => x.id === E1).metadata.boundary, 'dashboard');
  assert.ok(!isResolvedError(rows.find((x: any) => x.id === E3)));
  const again = await setErrorsResolved(ops, WS, [E1], true, 'dev@scalepods.test', { now });
  assert.deepEqual(again.unchanged, [E1], 'resolving twice changes nothing');
  const back = await setErrorsResolved(ops, WS, [E2], false, 'dev@scalepods.test', { now });
  assert.deepEqual(back.changed, [E2]);

  console.log('ALL_ADMIN_ERROR_TOOLS_TESTS_PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
