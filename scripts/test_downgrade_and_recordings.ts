/**
 * Offline checks with a fake Razorpay: run with  npx tsx scripts/test_downgrade_and_recordings.ts
 */
import assert from 'node:assert/strict';
import { PlanChangeError, scheduleDowngradeAtRazorpay, withdrawScheduledChange, type PlanChangeRazorpay } from '../lib/email/billing/plan-change';

process.env.SUPABASE_URL = 'https://db.example.test';

type Call = [string, ...unknown[]];
function fake(sub: Record<string, unknown>, fails: Partial<Record<'update' | 'cancel' | 'cancelScheduledChanges', unknown>> = {}) {
  const calls: Call[] = [];
  const run = (name: 'update' | 'cancel' | 'cancelScheduledChanges', ...args: unknown[]) => {
    calls.push([name, ...args]);
    if (fails[name]) return Promise.reject(fails[name]);
    return Promise.resolve({});
  };
  const razorpay: PlanChangeRazorpay = {
    subscriptions: {
      fetch: async () => sub,
      update: (id, params) => run('update', id, params),
      cancel: (id, atEnd) => run('cancel', id, atEnd),
      cancelScheduledChanges: (id) => run('cancelScheduledChanges', id),
    },
  };
  return { razorpay, calls };
}

let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
};
const code = (c: string) => (e: unknown) => e instanceof PlanChangeError && e.code === c;
const base = { subscriptionId: 'sub_1', targetPlanId: 'plan_low', confirmCancel: false };

async function main() {
  await test('card: the plan changes at Razorpay from the next period', async () => {
    const f = fake({ status: 'active', payment_method: 'card' });
    assert.equal(await scheduleDowngradeAtRazorpay({ ...base, razorpay: f.razorpay }), 'plan_change');
    assert.deepEqual(f.calls, [['update', 'sub_1', { plan_id: 'plan_low', schedule_change_at: 'cycle_end' }]]);
  });

  await test('card: a change already waiting is withdrawn first', async () => {
    const f = fake({ status: 'active', payment_method: 'card', has_scheduled_changes: true });
    await scheduleDowngradeAtRazorpay({ ...base, razorpay: f.razorpay });
    assert.deepEqual(f.calls.map((c) => c[0]), ['cancelScheduledChanges', 'update']);
  });

  await test('UPI: nothing happens until the customer agrees', async () => {
    const f = fake({ status: 'active', payment_method: 'upi' });
    await assert.rejects(scheduleDowngradeAtRazorpay({ ...base, razorpay: f.razorpay }), code('CANCEL_REQUIRED'));
    assert.deepEqual(f.calls, []);
  });

  await test('UPI: after agreeing, the subscription ends with the period', async () => {
    const f = fake({ status: 'active' });
    const how = await scheduleDowngradeAtRazorpay({ ...base, razorpay: f.razorpay, paymentMethod: 'upi', confirmCancel: true });
    assert.equal(how, 'cancel_at_period_end');
    assert.deepEqual(f.calls, [['cancel', 'sub_1', true]]);
  });

  await test('a refused change offers ending at the period end instead', async () => {
    const f = fake({ status: 'active', payment_method: 'card' }, { update: { statusCode: 400, error: { description: 'not allowed' } } });
    await assert.rejects(scheduleDowngradeAtRazorpay({ ...base, razorpay: f.razorpay }), code('CANCEL_REQUIRED'));
    assert.ok(!f.calls.some((c) => c[0] === 'cancel'));
  });

  await test('a Razorpay outage is reported and nothing is cancelled', async () => {
    const f = fake({ status: 'active', payment_method: 'card' }, { update: { statusCode: 500 } });
    await assert.rejects(scheduleDowngradeAtRazorpay({ ...base, razorpay: f.razorpay, confirmCancel: true }), code('RAZORPAY_ERROR'));
    assert.ok(!f.calls.some((c) => c[0] === 'cancel'));
  });

  await test('a failed cancel is never reported as done', async () => {
    const f = fake({ status: 'active', payment_method: 'upi' }, { cancel: { statusCode: 400 } });
    await assert.rejects(scheduleDowngradeAtRazorpay({ ...base, razorpay: f.razorpay, confirmCancel: true }), code('RAZORPAY_ERROR'));
  });

  await test('an ended subscription is left alone', async () => {
    const f = fake({ status: 'cancelled' });
    await assert.rejects(scheduleDowngradeAtRazorpay({ ...base, razorpay: f.razorpay, confirmCancel: true }), code('SUBSCRIPTION_NOT_ACTIVE'));
    assert.deepEqual(f.calls, []);
  });

  await test('keeping the current plan withdraws the change at Razorpay, or says it could not', async () => {
    const ok = fake({ has_scheduled_changes: true });
    await withdrawScheduledChange(ok.razorpay, 'sub_1');
    assert.deepEqual(ok.calls, [['cancelScheduledChanges', 'sub_1']]);
    const none = fake({ has_scheduled_changes: false });
    await withdrawScheduledChange(none.razorpay, 'sub_1');
    assert.deepEqual(none.calls, []);
    const bad = fake({ has_scheduled_changes: true }, { cancelScheduledChanges: { statusCode: 400 } });
    await assert.rejects(withdrawScheduledChange(bad.razorpay, 'sub_1'), code('RAZORPAY_ERROR'));
  });

  const { recordingLink, sharedRecordingLink, recordingPublicUrl } = await import('../lib/voice/engine/config');
  const stored = recordingPublicUrl('11111111-1111-1111-1111-111111111111/call_abcdef12.wav');

  await test('a stored recording is only ever given out as the signed-in link', () => {
    assert.equal(recordingLink(stored), '/api/voice/recordings/call_abcdef12');
    process.env.APP_PUBLIC_URL = 'https://app.example.test';
    assert.equal(sharedRecordingLink(stored), 'https://app.example.test/api/voice/recordings/call_abcdef12');
    assert.equal(recordingLink('https://other.example.test/file.wav'), null);
    assert.equal(recordingLink(null), null);
  });

  console.log(`\n${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
