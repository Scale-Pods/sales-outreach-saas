import assert from 'node:assert/strict';
import {
  applyUnsubscribeBodyAndFooter,
  buildUnsubscribeUrl,
  formatListUnsubscribeHeader,
  generateUnsubscribeToken,
  resolveUnsubscribePlaceholders,
  verifyUnsubscribeToken,
} from '../lib/email/unsubscribe';
import { getUnsubscribeSecret } from '../lib/email/config';
import { isRecordActivelySuppressed } from '../lib/email/suppression';

// 1. Secret handling: fail closed in production when unset
const prevNodeEnv = process.env.NODE_ENV;
const prevTokenSecret = process.env.UNSUBSCRIBE_TOKEN_SECRET;
const prevLegacySecret = process.env.UNSUBSCRIBE_SECRET;
const prevNextAuth = process.env.NEXTAUTH_SECRET;

try {
  delete process.env.UNSUBSCRIBE_TOKEN_SECRET;
  delete process.env.UNSUBSCRIBE_SECRET;
  delete process.env.NEXTAUTH_SECRET;
  (process.env as any).NODE_ENV = 'production';
  assert.throws(
    () => getUnsubscribeSecret(),
    /UNSUBSCRIBE_TOKEN_SECRET is required in production/
  );

  (process.env as any).NODE_ENV = 'development';
  const devSecret = getUnsubscribeSecret();
  assert.ok(devSecret.length >= 16, 'Dev fallback secret should be returned');
} finally {
  (process.env as any).NODE_ENV = prevNodeEnv;
  if (prevTokenSecret !== undefined) process.env.UNSUBSCRIBE_TOKEN_SECRET = prevTokenSecret;
  if (prevLegacySecret !== undefined) process.env.UNSUBSCRIBE_SECRET = prevLegacySecret;
  if (prevNextAuth !== undefined) process.env.NEXTAUTH_SECRET = prevNextAuth;
}

// Configure deterministic secret for token round-trip assertions
process.env.UNSUBSCRIBE_TOKEN_SECRET = 'test-unsub-secret-key-for-verification-32chars';

const WS_A = '11111111-1111-4111-8111-111111111111';
const WS_B = '22222222-2222-4222-8222-222222222222';
const CAMP_1 = '33333333-3333-4333-8333-333333333333';
const LEAD_1 = '44444444-4444-4444-8444-444444444444';

// 2. Token round-trip + tamper rejection + wrong-workspace rejection
const token = generateUnsubscribeToken({
  workspaceId: WS_A,
  email: 'Alice@Example.com ',
  campaignId: CAMP_1,
  leadId: LEAD_1,
});
const verified = verifyUnsubscribeToken(token);
assert.ok(verified, 'Valid token must verify');
assert.equal(verified?.version, 2);
assert.equal(verified?.workspaceId, WS_A);
assert.equal(verified?.email, 'alice@example.com');
assert.equal(verified?.campaignId, CAMP_1);
assert.equal(verified?.leadId, LEAD_1);

// Tamper last char
const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
assert.equal(verifyUnsubscribeToken(tampered), null, 'Tampered token must fail verification');

// Wrong workspace rejection
assert.equal(
  verifyUnsubscribeToken(token, { expectedWorkspaceId: WS_B }),
  null,
  'Wrong workspaceId must be rejected'
);

// Test/preview token flag round-trip
const testToken = generateUnsubscribeToken({
  workspaceId: WS_A,
  email: 'rep@scalepods.co',
  campaignId: CAMP_1,
  isTest: true,
});
const verifiedTest = verifyUnsubscribeToken(testToken);
assert.ok(verifiedTest, 'Test token must verify cryptographically');
assert.equal(verifiedTest?.isTest, true, 'Test token must preserve isTest flag');
assert.equal(verifiedTest?.email, 'rep@scalepods.co');

// Secret rotation fallback via UNSUBSCRIBE_TOKEN_SECRET_PREVIOUS
const prevRotation = process.env.UNSUBSCRIBE_TOKEN_SECRET_PREVIOUS;
try {
  process.env.UNSUBSCRIBE_TOKEN_SECRET = 'old-primary-secret-before-rotation-32chars';
  const legacySigned = generateUnsubscribeToken({
    workspaceId: WS_A,
    email: 'rotated@example.com',
    campaignId: CAMP_1,
  });
  process.env.UNSUBSCRIBE_TOKEN_SECRET = 'new-rotated-primary-secret-key-32chars';
  process.env.UNSUBSCRIBE_TOKEN_SECRET_PREVIOUS = 'old-primary-secret-before-rotation-32chars';
  const rotatedVerified = verifyUnsubscribeToken(legacySigned);
  assert.ok(rotatedVerified, 'Token signed with previous secret must still verify during rotation');
  assert.equal(rotatedVerified?.email, 'rotated@example.com');
} finally {
  process.env.UNSUBSCRIBE_TOKEN_SECRET = 'test-unsub-secret-key-for-verification-32chars';
  if (prevRotation !== undefined) {
    process.env.UNSUBSCRIBE_TOKEN_SECRET_PREVIOUS = prevRotation;
  } else {
    delete process.env.UNSUBSCRIBE_TOKEN_SECRET_PREVIOUS;
  }
}

// 3. {{unsubscribe_url}} replacement & fallback footer
const unsubUrl = buildUnsubscribeUrl('https://sales.scalepods.tech', {
  workspaceId: WS_A,
  email: 'alice@example.com',
  campaignId: CAMP_1,
  leadId: LEAD_1,
});
assert.ok(unsubUrl.startsWith('https://sales.scalepods.tech/api/email/unsubscribe?token='));

const replaced = resolveUnsubscribePlaceholders(
  '<p>Click <a href="{{unsubscribe_url}}">here</a> or {{ unsubscribe_link }}</p>',
  unsubUrl
);
assert.ok(replaced.includes(`href="${unsubUrl}"`), 'Placeholder must be replaced');
assert.ok(!replaced.includes('unsubscribe_url'), 'No raw tag remaining');

// Fallback footer injected cleanly before </body> when absent, and NOT duplicated when present
const htmlWithFallback = applyUnsubscribeBodyAndFooter({
  body: '<html><body><p>Hello</p></body></html>',
  isHtml: true,
  unsubscribeUrl: unsubUrl,
  shouldAppendFallbackFooter: true,
});
assert.ok(htmlWithFallback.includes(unsubUrl), 'Fallback footer must inject unsubscribe URL');
assert.ok(htmlWithFallback.endsWith('</body></html>'), 'Footer placed before closing body');

const htmlNoDuplicate = applyUnsubscribeBodyAndFooter({
  body: `<p>Hi — <a href="${unsubUrl}">Unsubscribe</a></p>`,
  isHtml: true,
  unsubscribeUrl: unsubUrl,
  shouldAppendFallbackFooter: true,
});
assert.equal(htmlNoDuplicate.split(unsubUrl).length - 1, 1, 'Must not append duplicate footer');

const textFallback = applyUnsubscribeBodyAndFooter({
  body: 'Hi Alice',
  isHtml: false,
  unsubscribeUrl: unsubUrl,
  shouldAppendFallbackFooter: true,
});
assert.ok(textFallback.includes(`Unsubscribe: ${unsubUrl}`), 'Plain text fallback appended');

// 4. Header formatting (RFC 8058 + optional mailto)
const hdrBoth = formatListUnsubscribeHeader(unsubUrl, 'sender@scalepods.tech');
assert.equal(
  hdrBoth.listUnsubscribe,
  `<${unsubUrl}>, <mailto:sender@scalepods.tech?subject=Unsubscribe>`
);
assert.equal(hdrBoth.listUnsubscribePost, 'List-Unsubscribe=One-Click');

const hdrUrlOnly = formatListUnsubscribeHeader(unsubUrl, null);
assert.equal(hdrUrlOnly.listUnsubscribe, `<${unsubUrl}>`);

// 5. Suppression filtering at send time (active vs resubscribed_at)
assert.equal(
  isRecordActivelySuppressed(
    { value: 'alice@example.com', resubscribed_at: null },
    'alice@example.com'
  ),
  true,
  'Active suppression row must block send'
);
assert.equal(
  isRecordActivelySuppressed(
    { value: 'example.com', resubscribed_at: null },
    'alice@example.com'
  ),
  true,
  'Domain suppression row must block matching email'
);
assert.equal(
  isRecordActivelySuppressed(
    { value: 'alice@example.com', resubscribed_at: '2026-12-11T12:00:00Z' },
    'alice@example.com'
  ),
  false,
  'Re-subscribed row must NOT block future campaigns/imports'
);

console.log('verify_unsubscribe_flow: ALL UNIT ASSERTIONS PASSED');
