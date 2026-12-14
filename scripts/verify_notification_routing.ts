import assert from 'node:assert/strict';
import {
  MAX_CAMPAIGN_RECIPIENTS,
  MAX_WORKSPACE_RECIPIENTS,
  parsePastedRecipientEmails,
  resolveRecipientsFromList,
  resolveRecipientsWithMigrationState,
  type NotificationRecipientRecord,
} from '../lib/email/notification-recipients';
import {
  createRecipientVerificationToken,
  createStopAlertsToken,
  hashNotificationToken,
  verifyNotificationToken,
} from '../lib/email/notification-tokens';

function rec(
  partial: Partial<NotificationRecipientRecord> & { id: string; email: string }
): NotificationRecipientRecord {
  return {
    workspace_id: 'ws-1',
    scope: 'workspace',
    campaign_id: null,
    display_name: null,
    categories: ['positive'],
    status: 'verified',
    unsubscribed_at: null,
    ...partial,
  };
}

async function main() {
  process.env.NOTIFICATION_TOKEN_SECRET = 'test-notif-token-secret-32chars-min';

  // 1. Constants match product spec
  assert.equal(MAX_WORKSPACE_RECIPIENTS, 10);
  assert.equal(MAX_CAMPAIGN_RECIPIENTS, 5);

  const wsVerifiedPos = rec({ id: 'w1', email: 'Founder@Acme.com', categories: ['positive'] });
  const wsVerifiedAll = rec({ id: 'w2', email: 'ops@acme.com', categories: ['all'] });
  const wsPending = rec({ id: 'w3', email: 'pending@acme.com', status: 'pending', categories: ['positive', 'all'] });
  const wsDisabled = rec({ id: 'w4', email: 'disabled@acme.com', status: 'disabled', categories: ['all'] });
  const wsBouncing = rec({ id: 'w5', email: 'bouncing@acme.com', status: 'bouncing', categories: ['all'] });
  const wsUnsubscribed = rec({
    id: 'w6',
    email: 'unsub@acme.com',
    status: 'verified',
    unsubscribed_at: '2026-12-01T00:00:00Z',
    categories: ['all'],
  });
  const wsDisconnect = rec({ id: 'w7', email: 'infra@acme.com', categories: ['disconnect'] });

  const campSameEmail = rec({
    id: 'c1',
    scope: 'campaign',
    campaign_id: 'camp-1',
    email: 'founder@acme.com', // lowercase duplicate of w1
    categories: ['positive', 'negative'],
  });
  const campAe = rec({
    id: 'c2',
    scope: 'campaign',
    campaign_id: 'camp-1',
    email: 'ae@acme.com',
    categories: ['positive'],
  });
  const campNegOnly = rec({
    id: 'c3',
    scope: 'campaign',
    campaign_id: 'camp-1',
    email: 'qa@acme.com',
    categories: ['negative'],
  });

  const wsAll = [wsVerifiedPos, wsVerifiedAll, wsPending, wsDisabled, wsBouncing, wsUnsubscribed, wsDisconnect];
  const campAll = [campSameEmail, campAe, campNegOnly];

  // 2. 'inherit' uses ONLY verified, non-unsubscribed workspace recipients matching category
  const inheritPos = resolveRecipientsFromList({
    routingMode: 'inherit',
    category: 'positive',
    workspaceRecipients: wsAll,
    campaignRecipients: campAll,
  });
  assert.deepEqual(
    inheritPos.map((r) => r.email),
    ['founder@acme.com', 'ops@acme.com']
  );

  // 'all' category does NOT trigger disconnect unless 'disconnect' explicitly selected (or vice versa)
  const inheritDisconnect = resolveRecipientsFromList({
    routingMode: 'inherit',
    category: 'disconnect',
    workspaceRecipients: wsAll,
    campaignRecipients: campAll,
  });
  assert.deepEqual(
    inheritDisconnect.map((r) => r.email),
    ['infra@acme.com']
  );

  // 3. 'add' merges campaign + workspace, deduping case-insensitively and preferring campaign metadata
  const addPos = resolveRecipientsFromList({
    routingMode: 'add',
    category: 'positive',
    workspaceRecipients: wsAll,
    campaignRecipients: campAll,
  });
  assert.deepEqual(
    addPos.map((r) => r.email),
    ['founder@acme.com', 'ae@acme.com', 'ops@acme.com']
  );
  assert.equal(addPos[0].id, 'c1', 'campaign recipient metadata wins on case-insensitive email match');

  const addNeg = resolveRecipientsFromList({
    routingMode: 'add',
    category: 'negative',
    workspaceRecipients: wsAll,
    campaignRecipients: campAll,
  });
  assert.deepEqual(
    addNeg.map((r) => r.email),
    ['founder@acme.com', 'qa@acme.com', 'ops@acme.com']
  );

  // 4. 'override' uses ONLY campaign recipients
  const overridePos = resolveRecipientsFromList({
    routingMode: 'override',
    category: 'positive',
    workspaceRecipients: wsAll,
    campaignRecipients: campAll,
  });
  assert.deepEqual(
    overridePos.map((r) => r.email),
    ['founder@acme.com', 'ae@acme.com']
  );

  // 5. parsePastedRecipientEmails handles comma, semicolon, newline, Display Name <email>, and deduplicates
  const parsed = parsePastedRecipientEmails(
    'Alex <Alex@Company.com>; ops@company.com\nfounder@company.com, invalid-email, alex@company.com'
  );
  assert.deepEqual(parsed, [
    { email: 'alex@company.com', display_name: 'Alex' },
    { email: 'ops@company.com', display_name: null },
    { email: 'founder@company.com', display_name: null },
  ]);

  // 6. Signed HMAC verification (7d) and stop-alerts tokens + cross-purpose rejection
  const { token: verifyTok, tokenHash, expiresAtIso } = createRecipientVerificationToken({
    recipientId: 'rec-1',
    workspaceId: 'ws-1',
    email: 'AE@Company.com',
  });
  assert.equal(hashNotificationToken(verifyTok), tokenHash);
  assert.ok(new Date(expiresAtIso).getTime() > Date.now() + 6 * 24 * 3600 * 1000);

  const verifiedPayload = verifyNotificationToken(verifyTok, 'verify_notification_recipient');
  assert.ok(verifiedPayload);
  assert.equal(verifiedPayload.e, 'ae@company.com');
  assert.equal(verifyNotificationToken(verifyTok, 'stop_notification_alerts'), null);
  assert.equal(verifyNotificationToken(`${verifyTok}tamper`, 'verify_notification_recipient'), null);

  const stopTok = createStopAlertsToken({
    recipientId: 'rec-1',
    workspaceId: 'ws-1',
    email: 'ae@company.com',
  });
  const stopPayload = verifyNotificationToken(stopTok, 'stop_notification_alerts');
  assert.ok(stopPayload);
  assert.equal(verifyNotificationToken(stopTok, 'verify_notification_recipient'), null);

  // Expired verification token returns null
  const { token: expiredTok } = createRecipientVerificationToken({
    recipientId: 'rec-1',
    workspaceId: 'ws-1',
    email: 'ae@company.com',
    ttlSeconds: -10,
  });
  assert.equal(verifyNotificationToken(expiredTok, 'verify_notification_recipient'), null);

  // 7. Item A: Legacy fallback NEVER resurrects alerts after migration
  const legacySettings = {
    workspace_id: 'ws-1',
    notify_email: 'legacy@acme.com',
    notify_on_positive: true,
    notify_on_negative: false,
    notify_on_ooo: false,
    notify_on_all_replies: false,
    notify_on_disconnect: true,
  };

  // 7a. Remove all recipients on migrated workspace -> NO alerts
  const removedAll = resolveRecipientsWithMigrationState({
    workspaceId: 'ws-1',
    tableMissing: false,
    migratedAt: '2026-12-14T00:00:00Z',
    routingMode: 'inherit',
    category: 'positive',
    workspaceRecipients: [],
    campaignRecipients: [],
    legacySettings,
  });
  assert.deepEqual(removedAll, []);

  // 7b. Recipient clicked "Stop these alerts" -> NO alerts (does not fall back to legacy)
  const unsubRes = resolveRecipientsWithMigrationState({
    workspaceId: 'ws-1',
    tableMissing: false,
    migratedAt: null,
    routingMode: 'inherit',
    category: 'positive',
    workspaceRecipients: [wsUnsubscribed],
    campaignRecipients: [],
    legacySettings,
  });
  assert.deepEqual(unsubRes, []);

  // 7c. Table missing (42P01 before 048 applied) -> legacy works for positive AND error/disconnect
  const missingPos = resolveRecipientsWithMigrationState({
    workspaceId: 'ws-1',
    tableMissing: true,
    migratedAt: null,
    routingMode: 'inherit',
    category: 'positive',
    workspaceRecipients: [],
    campaignRecipients: [],
    legacySettings,
  });
  assert.equal(missingPos.length, 1);
  assert.equal(missingPos[0].email, 'legacy@acme.com');

  const missingDisconnect = resolveRecipientsWithMigrationState({
    workspaceId: 'ws-1',
    tableMissing: true,
    migratedAt: null,
    routingMode: 'inherit',
    category: 'disconnect',
    workspaceRecipients: [],
    campaignRecipients: [],
    legacySettings,
  });
  assert.equal(missingDisconnect.length, 1);

  // 7d. Unmigrated workspace (table exists, zero rows, migratedAt === null) -> legacy works
  const unmigratedRes = resolveRecipientsWithMigrationState({
    workspaceId: 'ws-1',
    tableMissing: false,
    migratedAt: null,
    routingMode: 'inherit',
    category: 'positive',
    workspaceRecipients: [],
    campaignRecipients: [],
    legacySettings,
  });
  assert.equal(unmigratedRes.length, 1);
  assert.equal(unmigratedRes[0].email, 'legacy@acme.com');

  console.log('verify_notification_routing: ALL ASSERTIONS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
