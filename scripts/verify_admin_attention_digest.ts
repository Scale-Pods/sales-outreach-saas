/**
 * Daily attention digest: one morning e-mail to the ScalePods team.
 * Run: SUPABASE_URL=https://fake.supabase.co npx tsx scripts/verify_admin_attention_digest.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import type { AttentionWorkspace, PlatformAttention } from '../lib/email/admin/attention';
import {
  buildAttentionDigest,
  DIGEST_MAX_WORKSPACES,
  digestHourReached,
  digestLocalDate,
  digestLockKey,
  loadDigestTickets,
  maybeSendAttentionDigest,
  resetDigestMemoryForTests,
} from '../lib/email/admin/attention-digest';

const morning = new Date('2026-12-17T03:45:00Z'); // 09:15 IST
const early = new Date('2026-12-17T03:29:00Z'); // 08:59 IST

const ws = (name: string, critical: number, warning: number, info = 0, id = name.toLowerCase().replace(/\W+/g, '-')): AttentionWorkspace => ({
  workspaceId: id,
  name,
  critical,
  warning,
  info,
  issues: [
    ...(critical ? [{ kind: 'inbox_reconnect' as const, severity: 'critical' as const, count: critical, label: `${critical} inbox to reconnect` }] : []),
    ...(warning ? [{ kind: 'leads_overdue' as const, severity: 'warning' as const, count: warning, label: `${warning} leads over an hour late` }] : []),
    ...(info ? [{ kind: 'replies_waiting' as const, severity: 'info' as const, count: info, label: `${info} AI replies waiting over a day` }] : []),
  ],
});

const attention = (workspaces: AttentionWorkspace[], extra: Partial<PlatformAttention> = {}): PlatformAttention => ({
  checkedAt: morning.toISOString(),
  engine: { lastTickAt: new Date(morning.getTime() - 60_000).toISOString(), stale: false },
  workspaces,
  truncated: [],
  checksFailed: [],
  ...extra,
});

async function main() {
  // 1. Clock: 9:00 India time
  assert.equal(digestHourReached(early), false);
  assert.equal(digestHourReached(morning), true);
  assert.equal(digestLocalDate(new Date('2026-12-16T19:00:00Z')), '2026-12-17', 'date is India date');
  assert.equal(digestLockKey('2026-12-17'), 'admin_attention_digest:2026-12-17');

  // 2. Quiet day: nothing to send; info-only items never trigger a send alone
  assert.equal(buildAttentionDigest(attention([]), { waitingOnTeam: 0, oldestWaitingAt: null }, { now: morning }), null);
  assert.equal(buildAttentionDigest(attention([ws('Calm Co', 0, 0, 3)]), null, { now: morning }), null);
  const forced = buildAttentionDigest(attention([]), null, { now: morning, force: true })!;
  assert.match(forced.subject, /all clear/);
  assert.match(forced.text, /No customer workspace has an open issue/);

  // 3. Worst first, links to Diagnose, ticket line, escaping
  const mail = buildAttentionDigest(
    attention([ws('Warn Only', 0, 4), ws('<b>Evil</b> & Co', 1, 0), ws('Calm Co', 0, 0, 2), ws('Both Bad', 2, 1)]),
    { waitingOnTeam: 2, oldestWaitingAt: new Date(morning.getTime() - 30 * 3600_000).toISOString() },
    { now: morning, appUrl: 'https://sales.scalepods.tech/' }
  )!;
  assert.equal(mail.subject, 'ScalePods daily check 2026-12-17: 3 workspaces need you, 2 tickets waiting');
  const order = ['Both Bad', '<b>Evil</b> & Co', 'Warn Only', 'Calm Co'].map((n) => mail.text.indexOf(n));
  assert.ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), `ranked: ${order}`);
  assert.match(mail.text, /2 support tickets are waiting on the team\. The oldest has waited 30 hours\. https:\/\/sales\.scalepods\.tech\/admin\/email\/tickets/);
  assert.match(mail.text, /https:\/\/sales\.scalepods\.tech\/admin\/email\/workspaces\/both-bad\?tab=diagnose/);
  assert.ok(mail.html.includes('&lt;b&gt;Evil&lt;/b&gt; &amp; Co'), 'workspace names escaped in html');
  assert.ok(!mail.html.includes('<b>Evil</b>'));
  assert.ok(!mail.subject.includes('\n'));

  // 4. Engine stopped leads the mail and sends even with no workspace issues
  const down = buildAttentionDigest(
    attention([], { engine: { lastTickAt: new Date(morning.getTime() - 3 * 3600_000).toISOString(), stale: true } }),
    null,
    { now: morning }
  )!;
  assert.match(down.subject, /email engine stopped/);
  assert.match(down.text, /^The email engine has stopped \(last ran 3 hours ago\)/);
  assert.match(down.text, /scalepods-email-tick/);

  // 5. Long lists are cut, with a count; failed checks are named
  const many = buildAttentionDigest(
    attention(Array.from({ length: 20 }, (_, i) => ws(`Shop ${String(i).padStart(2, '0')}`, 1, 0)), { checksFailed: ['webhooks: timeout'] }),
    null,
    { now: morning }
  )!;
  assert.equal((many.text.match(/^\d+\. /gm) || []).length, DIGEST_MAX_WORKSPACES);
  assert.match(many.text, /And 5 more on the admin overview/);
  assert.match(many.text, /Some checks could not run: webhooks: timeout/);

  // 6. Ticket count from the database: open + in progress only, oldest first
  const db = createFakeSupabase({
    support_tickets: [
      { id: 't1', status: 'open', created_at: '2026-12-16T01:00:00Z' },
      { id: 't2', status: 'in_progress', created_at: '2026-12-15T01:00:00Z' },
      { id: 't3', status: 'resolved', created_at: '2026-12-01T01:00:00Z' },
      { id: 't4', status: 'waiting_customer', created_at: '2026-12-02T01:00:00Z' },
    ],
  });
  assert.deepEqual(await loadDigestTickets(db), { waitingOnTeam: 2, oldestWaitingAt: '2026-12-15T01:00:00Z' });
  assert.equal(await loadDigestTickets({ from: () => { throw new Error('down'); } }), null);

  // 7. Runner: once a day, before 9 nothing, lock shared between schedulers
  const locks = new Set<string>();
  const sent: Array<{ to: string[]; subject: string }> = [];
  let attentionLoads = 0;
  const deps = (over: Record<string, any> = {}) => ({
    acquireLock: async (key: string) => {
      if (locks.has(key)) return false;
      locks.add(key);
      return true;
    },
    loadAttention: async () => {
      attentionLoads += 1;
      return attention([ws('Both Bad', 2, 1)]);
    },
    loadTickets: async () => ({ waitingOnTeam: 0, oldestWaitingAt: null }),
    send: async (m: { to: string[]; subject: string }) => {
      sent.push(m);
      return true;
    },
    recipients: ['naveen@scalepods.co', 'not-an-email', 'info@scalepods.co'],
    ...over,
  });

  resetDigestMemoryForTests();
  assert.deepEqual(await maybeSendAttentionDigest({ ...deps(), now: early }), { sent: false, date: '2026-12-17', reason: 'too_early' });
  assert.equal(attentionLoads, 0, 'no database work before 9');
  const first = await maybeSendAttentionDigest({ ...deps(), now: morning });
  assert.deepEqual(first, { sent: true, date: '2026-12-17', recipients: 2 });
  assert.deepEqual(sent[0].to, ['naveen@scalepods.co', 'info@scalepods.co'], 'only valid addresses');
  const again = await maybeSendAttentionDigest({ ...deps(), now: new Date(morning.getTime() + 60_000) });
  assert.equal(again.sent, false);
  assert.equal((again as any).reason, 'already_done');
  // A second server (fresh memory) hits the database lock and does not send
  resetDigestMemoryForTests();
  const otherServer = await maybeSendAttentionDigest({ ...deps(), now: new Date(morning.getTime() + 120_000) });
  assert.equal((otherServer as any).reason, 'already_done');
  assert.equal(sent.length, 1, 'sent exactly once');
  // Next day sends again
  resetDigestMemoryForTests();
  const tomorrow = await maybeSendAttentionDigest({ ...deps(), now: new Date(morning.getTime() + 24 * 3600_000) });
  assert.equal(tomorrow.sent, true);
  assert.equal(sent.length, 2);

  // Quiet day: lock taken, nothing sent
  resetDigestMemoryForTests();
  const quiet = await maybeSendAttentionDigest({
    ...deps({ loadAttention: async () => attention([]), acquireLock: async () => true }),
    now: morning,
  });
  assert.equal((quiet as any).reason, 'nothing_to_report');
  resetDigestMemoryForTests();
  const noRecipients = await maybeSendAttentionDigest({ ...deps({ recipients: [] }), now: morning });
  assert.equal((noRecipients as any).reason, 'no_recipients');
  resetDigestMemoryForTests();
  const failing = await maybeSendAttentionDigest({ ...deps({ acquireLock: async () => true, send: async () => false }), now: morning });
  assert.equal((failing as any).reason, 'send_failed');
  resetDigestMemoryForTests();
  const broken = await maybeSendAttentionDigest({
    ...deps({ acquireLock: async () => { throw new Error('lock_error'); } }),
    now: morning,
  });
  assert.equal((broken as any).reason, 'error');

  // 8. Wiring
  const tick = fs.readFileSync('app/api/email/cron/tick/route.ts', 'utf8');
  assert.match(tick, /after\(\(\) => runDailyAttentionDigest\(admin\)/);
  const runner = fs.readFileSync('lib/email/admin/attention-digest-runner.ts', 'utf8');
  assert.match(runner, /recipients: EMAIL_ERROR_EMAILS/);
  assert.match(runner, /try_acquire_worker_lock/);
  const route = fs.readFileSync('app/api/email/admin/attention/digest/route.ts', 'utf8');
  assert.match(route, /withAdminAction/);
  const panel = fs.readFileSync('components/email/admin/AdminAttentionPanel.tsx', 'utf8');
  assert.match(panel, /\/api\/email\/admin\/attention\/digest/);
  assert.ok(!/bg-popover/.test(panel));

  console.log('ALL_ADMIN_ATTENTION_DIGEST_TESTS_PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
