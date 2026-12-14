import assert from 'node:assert/strict';
import {
  classifyStaleDeliveryRecovery,
  isSystemOrBounceInbound,
  runNotificationDeliveryPipeline,
  shouldSuppressAccountErrorAlert,
  type DeliveryPipelineDeps,
  type OutboxDispatchPayload,
} from '../lib/email/reply-notifications';
import { constantTimeEqual } from '../lib/email/crypto';
import {
  renderReplyAlertEmail,
  resolveAlertAppBaseUrl,
  sanitizeNotificationHeaderText,
  stripQuotedHistoryAndSignature,
} from '../lib/email/notification-template';
import {
  resolveDeepLinkWorkspaceDecision,
  sanitizeLocalRedirectPath,
} from '../lib/email/url-safety';

function makePayload(overrides: Partial<OutboxDispatchPayload> = {}): OutboxDispatchPayload {
  return {
    workspaceId: 'ws-111',
    campaignId: 'camp-222',
    threadId: 'thr-333',
    messageId: 'msg-444',
    recipientId: 'rec-555',
    recipientEmail: 'ae@company.com',
    category: 'positive',
    purpose: 'alert',
    subject: 'Positive reply — Alice <Acme>',
    html: '<p>Let us talk Tuesday</p>',
    text: 'Let us talk Tuesday',
    leadEmail: 'alice@acme.com',
    detectedIntent: 'interested',
    dedupeKey: 'msg-444:positive:ae@company.com',
    ...overrides,
  };
}

function makeMemoryDeps(opts: {
  recentCount?: number;
  sendResults?: Array<{
    ok: boolean;
    provider: 'smtp' | 'gmail_oauth' | 'webhook' | 'none';
    messageId: string;
    ambiguous: boolean;
    hardFailure: boolean;
    failoverUsed: boolean;
    error?: string;
  }>;
  throwOnSend?: Error;
}): {
  deps: DeliveryPipelineDeps;
  rows: Map<string, Record<string, unknown>>;
  sendCalls: number;
  recordedOutcomes: Array<{ ok: boolean; hardFailure?: boolean; error?: string }>;
} {
  const rows = new Map<string, Record<string, unknown>>();
  const dedupeIndex = new Set<string>();
  const recordedOutcomes: Array<{ ok: boolean; hardFailure?: boolean; error?: string }> = [];
  let sendCalls = 0;

  const deps: DeliveryPipelineDeps = {
    reserveOutboxRow: async (payload) => {
      if (dedupeIndex.has(payload.dedupeKey)) {
        return { inserted: false, rowId: '' };
      }
      dedupeIndex.add(payload.dedupeKey);
      const rowId = `row-${rows.size + 1}`;
      rows.set(rowId, { ...payload, status: 'pending', attempts: 0 });
      return { inserted: true, rowId };
    },
    countRecentSentForRecipient: async () => opts.recentCount ?? 0,
    updateOutboxRow: async (rowId, patch) => {
      const existing = rows.get(rowId) || {};
      rows.set(rowId, { ...existing, ...patch });
    },
    sendPlatformMail: async () => {
      sendCalls += 1;
      if (opts.throwOnSend) throw opts.throwOnSend;
      const list = opts.sendResults || [];
      const next = list[Math.min(sendCalls - 1, list.length - 1)] || {
        ok: true,
        provider: 'smtp',
        messageId: '<m@scalepods.co>',
        ambiguous: false,
        hardFailure: false,
        failoverUsed: false,
      };
      return next;
    },
    recordRecipientOutcome: async (_id, outcome) => {
      recordedOutcomes.push(outcome);
    },
    maxInlineAttempts: 3,
    retryDelayMs: () => 0,
  };

  return {
    deps,
    rows,
    get sendCalls() {
      return sendCalls;
    },
    recordedOutcomes,
  } as any;
}

async function main() {
  const savedAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const savedNodeEnv = process.env.NODE_ENV;
  try {
    process.env.NEXT_PUBLIC_APP_URL = 'https://sales.scalepods.tech';

    // 1. Dedupe key idempotency (second run skips)
    const mem1 = makeMemoryDeps({
      sendResults: [
        {
          ok: true,
          provider: 'smtp',
          messageId: '<m1@scalepods.co>',
          ambiguous: false,
          hardFailure: false,
          failoverUsed: false,
        },
      ],
    });
    const r1a = await runNotificationDeliveryPipeline(makePayload(), mem1.deps, {
      isPlatformMailConfigured: true,
    });
    const r1b = await runNotificationDeliveryPipeline(makePayload(), mem1.deps, {
      isPlatformMailConfigured: true,
    });
    assert.equal(r1a.status, 'sent');
    assert.equal(r1b.status, 'duplicate');
    assert.equal(mem1.recordedOutcomes.length, 1);
    assert.equal(mem1.recordedOutcomes[0].ok, true);

    // 2. Retry up to 3 attempts, succeeding on 3rd attempt
    let attemptCounter = 0;
    const rows2 = new Map<string, Record<string, unknown>>();
    const res2 = await runNotificationDeliveryPipeline(
      makePayload({ dedupeKey: 'k-retry' }),
      {
        reserveOutboxRow: async () => ({ inserted: true, rowId: 'r-2' }),
        countRecentSentForRecipient: async () => 0,
        updateOutboxRow: async (id, patch) => {
          rows2.set(id, patch);
        },
        sendPlatformMail: async () => {
          attemptCounter += 1;
          if (attemptCounter < 3) {
            return {
              ok: false,
              provider: 'none',
              messageId: '<m2@scalepods.co>',
              ambiguous: false,
              hardFailure: false,
              failoverUsed: true,
              error: 'Temporary 421 busy',
            };
          }
          return {
            ok: true,
            provider: 'gmail_oauth',
            messageId: '<m2@scalepods.co>',
            ambiguous: false,
            hardFailure: false,
            failoverUsed: true,
          };
        },
        maxInlineAttempts: 3,
        retryDelayMs: () => 0,
      },
      { isPlatformMailConfigured: true }
    );
    assert.equal(res2.status, 'sent');
    assert.equal(res2.attempts, 3);
    assert.equal(attemptCounter, 3);

    // 3. Ambiguous post-DATA timeout stops immediately on attempt 1 (zero retries)
    let ambAttempts = 0;
    const res3 = await runNotificationDeliveryPipeline(
      makePayload({ dedupeKey: 'k-ambiguous' }),
      {
        reserveOutboxRow: async () => ({ inserted: true, rowId: 'r-3' }),
        countRecentSentForRecipient: async () => 0,
        updateOutboxRow: async () => {},
        sendPlatformMail: async () => {
          ambAttempts += 1;
          return {
            ok: false,
            provider: 'smtp',
            messageId: '<m3@scalepods.co>',
            ambiguous: true,
            hardFailure: false,
            failoverUsed: false,
            error: 'Socket timeout after DATA',
          };
        },
        maxInlineAttempts: 3,
        retryDelayMs: () => 0,
      },
      { isPlatformMailConfigured: true }
    );
    assert.equal(res3.status, 'ambiguous');
    assert.equal(ambAttempts, 1, 'Must never retry or resend ambiguous deliveries');

    // 4. Total failure does NOT throw and marks status='failed'
    const res4 = await runNotificationDeliveryPipeline(
      makePayload({ dedupeKey: 'k-fail' }),
      {
        reserveOutboxRow: async () => ({ inserted: true, rowId: 'r-4' }),
        countRecentSentForRecipient: async () => 0,
        updateOutboxRow: async () => {},
        sendPlatformMail: async () => ({
          ok: false,
          provider: 'none',
          messageId: '<m4@scalepods.co>',
          ambiguous: false,
          hardFailure: true,
          failoverUsed: true,
          error: '550 5.1.1 User unknown',
        }),
        maxInlineAttempts: 3,
        retryDelayMs: () => 0,
      },
      { isPlatformMailConfigured: true }
    );
    assert.equal(res4.status, 'failed');
    assert.equal(res4.attempts, 3);

    // 5. Hourly rate cap (>= 20 alerts/hr) returns 'throttled' and records human-readable reason in outbox
    let throttledSendCalled = false;
    const rows5 = new Map<string, Record<string, unknown>>();
    const res5 = await runNotificationDeliveryPipeline(
      makePayload({ dedupeKey: 'k-throttle' }),
      {
        reserveOutboxRow: async () => {
          rows5.set('r-5', { status: 'queued' });
          return { inserted: true, rowId: 'r-5' };
        },
        countRecentSentForRecipient: async () => 20,
        updateOutboxRow: async (id, patch) => {
          rows5.set(id, patch);
        },
        sendPlatformMail: async () => {
          throttledSendCalled = true;
          throw new Error('Should not send when throttled');
        },
      },
      { isPlatformMailConfigured: true }
    );
    assert.equal(res5.status, 'throttled');
    assert.equal(throttledSendCalled, false);
    assert.equal(rows5.get('r-5')?.status, 'throttled');
    assert.ok(String(rows5.get('r-5')?.lastError || '').includes('20 alerts/hour'));

    // 5b. Suppressed .internal recipient stores 'skipped' in outbox with reason
    const rows5b = new Map<string, Record<string, unknown>>();
    const res5b = await runNotificationDeliveryPipeline(
      makePayload({
        dedupeKey: 'k-skipped-internal',
        recipientEmail: 'qa_test@scalepods.internal',
      }),
      {
        reserveOutboxRow: async () => {
          rows5b.set('r-5b', { status: 'queued' });
          return { inserted: true, rowId: 'r-5b' };
        },
        countRecentSentForRecipient: async () => 0,
        updateOutboxRow: async (id, patch) => {
          rows5b.set(id, patch);
        },
        sendPlatformMail: async () => {
          throw new Error('Should not call platform mailer for .internal');
        },
      },
      { isPlatformMailConfigured: true }
    );
    assert.equal(res5b.status, 'skipped');
    assert.equal(rows5b.get('r-5b')?.status, 'skipped');
    assert.ok(String(rows5b.get('r-5b')?.lastError || '').includes('.internal'));

    // 5c. Stale 'queued'/'sending' recovery (Item D)
    const staleQueued = classifyStaleDeliveryRecovery({ status: 'queued', attempts: 0 });
    assert.equal(staleQueued.nextStatus, 'failed');
    assert.ok(staleQueued.nextAttemptAt);

    const staleSendingZeroAttempts = classifyStaleDeliveryRecovery({ status: 'sending', attempts: 0 });
    assert.equal(staleSendingZeroAttempts.nextStatus, 'failed');

    const staleSendingInFlight = classifyStaleDeliveryRecovery({ status: 'sending', attempts: 1 });
    assert.equal(staleSendingInFlight.nextStatus, 'ambiguous');
    assert.equal(staleSendingInFlight.nextAttemptAt, null);

    // 6. Template hostile inputs: XSS, CRLF headers, bidi/zero-width, defanged prospect URLs, quote/sig strip, 4k cap
    const crlfHeader = sanitizeNotificationHeaderText('Q1 Pitch\r\nBcc: attacker@evil.com\u202E\u200B');
    assert.ok(!crlfHeader.includes('\r') && !crlfHeader.includes('\n'));
    assert.ok(!crlfHeader.includes('\u202E') && !crlfHeader.includes('\u200B'));

    const quotedAndSig = stripQuotedHistoryAndSignature(
      [
        'Sounds great, let us meet Thursday at 2pm.\u202E Check https://phish.evil.com/steal',
        '-- ',
        'John Doe',
        'Sent from my iPhone',
        'On Mon, Jan 1, 2026 John wrote:',
        '> old quoted thread line',
      ].join('\n')
    );
    assert.ok(!quotedAndSig.excerpt.includes('old quoted thread line'));
    assert.ok(!quotedAndSig.excerpt.includes('Sent from my iPhone'));
    assert.ok(!quotedAndSig.excerpt.includes('\u202E'));

    const longBody = 'A'.repeat(10_000);
    const renderedLong = renderReplyAlertEmail({
      workspaceId: 'ws-1',
      category: 'positive',
      leadName: '<script>alert(1)</script> Alice\r\nX-Hdr: bad',
      leadEmail: 'alice@acme.com',
      campaignName: 'Q4 Outreach\r\nBcc: evil@evil.com',
      replySubject: 'Re: Intro <img src=x onerror=alert(1)>',
      replyBodyText: `${longBody}\nVisit https://evil.example.org/login?x=1`,
      threadKey: 'thr-1',
      messageId: 'msg-1',
      stopAlertsUrl: 'https://sales.scalepods.tech/api/email/notifications/unsubscribe?token=abc',
    });
    assert.ok(!renderedLong.subject.includes('\r') && !renderedLong.subject.includes('\n'));
    assert.ok(!renderedLong.html.includes('<script>'));
    assert.ok(!renderedLong.html.includes('<img src=x'));
    assert.ok(renderedLong.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(renderedLong.html.includes('read the full reply in Unibox'));
    assert.ok(renderedLong.text.includes('https://sales.scalepods.tech/dashboard/email?tab=unibox'));

    // Prospect URLs in body are defanged and never turned into clickable <a href> links
    const renderedUrl = renderReplyAlertEmail({
      workspaceId: 'ws-1',
      category: 'positive',
      leadEmail: 'bob@acme.com',
      replyBodyText: 'Please check https://malicious-site.example.com/offer and http://sub.bad.org/x',
      threadKey: 'thr-2',
      messageId: 'msg-2',
      stopAlertsUrl: 'https://sales.scalepods.tech/api/email/notifications/unsubscribe?token=xyz',
    });
    assert.ok(!renderedUrl.html.includes('href="https://malicious-site.example.com'));
    assert.ok(renderedUrl.html.includes('https<span>://</span>'));
    assert.ok(renderedUrl.html.includes('http<span>://</span>'));

    // Empty reply still renders cleanly
    const renderedEmpty = renderReplyAlertEmail({
      workspaceId: 'ws-1',
      category: 'positive',
      leadEmail: 'empty@acme.com',
      replyBodyText: '',
      threadKey: 'thr-3',
      messageId: null,
      stopAlertsUrl: 'https://sales.scalepods.tech/api/email/notifications/unsubscribe?token=empty',
    });
    assert.ok(renderedEmpty.html.includes('No reply text preview available') || renderedEmpty.text.length > 20);

    // Production localhost refusal
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    assert.throws(() => resolveAlertAppBaseUrl(), /must not resolve to localhost/);
    process.env.NEXT_PUBLIC_APP_URL = 'https://sales.scalepods.tech';
    assert.equal(resolveAlertAppBaseUrl(), 'https://sales.scalepods.tech');

    // 7. Deep-link open-redirect defense & workspace decision
    assert.equal(sanitizeLocalRedirectPath('//evil.com'), '/');
    assert.equal(sanitizeLocalRedirectPath('/\\evil.com'), '/');
    assert.equal(sanitizeLocalRedirectPath('https://evil.com/steal'), '/');
    assert.equal(sanitizeLocalRedirectPath('javascript:alert(1)'), '/');
    assert.equal(sanitizeLocalRedirectPath('/dashboard/email\r\nHeader: bad'), '/');
    assert.equal(
      sanitizeLocalRedirectPath('/dashboard/email?tab=unibox&workspace=w1&thread=t1&message=m1'),
      '/dashboard/email?tab=unibox&workspace=w1&thread=t1&message=m1'
    );

    assert.deepEqual(
      resolveDeepLinkWorkspaceDecision({
        requestedWorkspaceId: 'ws-2',
        activeWorkspaceId: 'ws-1',
        memberWorkspaces: [{ id: 'ws-1' }, { id: 'ws-2' }],
      }),
      { action: 'switch', targetWorkspaceId: 'ws-2' }
    );
    assert.deepEqual(
      resolveDeepLinkWorkspaceDecision({
        requestedWorkspaceId: 'ws-3',
        activeWorkspaceId: 'ws-1',
        memberWorkspaces: [{ id: 'ws-1' }, { id: 'ws-2' }],
      }),
      { action: 'no_access', requestedWorkspaceId: 'ws-3' }
    );

    // 8. Inbound loop/bounce protection
    assert.equal(
      isSystemOrBounceInbound({
        fromEmail: 'mailer-daemon@googlemail.com',
        subject: 'Delivery Status Notification (Failure)',
        headers: {},
      }),
      true
    );
    assert.equal(
      isSystemOrBounceInbound({
        fromEmail: 'noreply@saas.com',
        subject: 'Re: Hello',
        headers: { 'Auto-Submitted': 'auto-replied' },
      }),
      true
    );
    assert.equal(
      isSystemOrBounceInbound({
        fromEmail: 'alice@acme.com',
        subject: 'Re: Quick question',
        headers: {},
      }),
      false
    );

    // 9. Exact execution order: reserve -> sending (attempts incremented) -> transport -> final outcome
    const trace: string[] = [];
    const orderRes = await runNotificationDeliveryPipeline(
      makePayload({ dedupeKey: 'k-order' }),
      {
        reserveOutboxRow: async () => {
          trace.push('reserve');
          return { inserted: true, rowId: 'r-order' };
        },
        countRecentSentForRecipient: async () => 0,
        updateOutboxRow: async (_id, patch) => {
          trace.push(`update:${patch.status}:${patch.attempts}`);
        },
        sendPlatformMail: async () => {
          trace.push('transport');
          return {
            ok: true,
            provider: 'smtp',
            messageId: '<ord@scalepods.co>',
            ambiguous: false,
            hardFailure: false,
            failoverUsed: false,
          };
        },
        maxInlineAttempts: 3,
      },
      { isPlatformMailConfigured: true }
    );
    assert.equal(orderRes.status, 'sent');
    assert.deepEqual(trace, ['reserve', 'update:sending:1', 'transport', 'update:sent:1']);

    // 10. Disconnect alert 24h rolling dedupe with reconnect reset
    const baseNow = Date.parse('2026-12-14T12:00:00.000Z');
    assert.equal(
      shouldSuppressAccountErrorAlert({ lastAlertSentAt: null, lastConnectedAt: null, nowMs: baseNow }),
      false,
      'First disconnect alert must send'
    );
    assert.equal(
      shouldSuppressAccountErrorAlert({
        lastAlertSentAt: '2026-12-14T10:00:00.000Z',
        lastConnectedAt: '2026-12-13T09:00:00.000Z',
        nowMs: baseNow,
      }),
      true,
      'Second disconnect within 24h without reconnect must be suppressed'
    );
    assert.equal(
      shouldSuppressAccountErrorAlert({
        lastAlertSentAt: '2026-12-13T11:00:00.000Z',
        lastConnectedAt: null,
        nowMs: baseNow,
      }),
      false,
      'Disconnect after >24h must send again'
    );
    assert.equal(
      shouldSuppressAccountErrorAlert({
        lastAlertSentAt: '2026-12-14T10:00:00.000Z',
        lastConnectedAt: '2026-12-14T11:00:00.000Z',
        nowMs: baseNow,
      }),
      false,
      'Disconnect within 24h MUST send if account reconnected in between'
    );

    // 11. Length-safe constant-time comparison
    assert.equal(constantTimeEqual('short', 'much-longer-secret-value'), false);
    assert.equal(constantTimeEqual('same-secret', 'same-secret'), true);

    console.log('verify_notification_pipeline: ALL ASSERTIONS PASSED');
  } finally {
    if (savedAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = savedAppUrl;
    if (savedNodeEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
    else (process.env as Record<string, string | undefined>).NODE_ENV = savedNodeEnv;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
