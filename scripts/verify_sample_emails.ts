/**
 * "[Sample]" e-mails: every sample is marked, the campaign sample's unsubscribe link is a test link
 * (clicking it suppresses nobody), and the send route can only reach the signed-in admin's address.
 */
import fs from 'fs';
import path from 'path';

process.env.UNSUBSCRIBE_TOKEN_SECRET = process.env.UNSUBSCRIBE_TOKEN_SECRET || 'verify-sample-secret';

let failures = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name}`, detail ?? '');
  }
}

async function main() {
  const { buildSampleEmails, SAMPLE_PREFIX } = await import('../lib/email/admin/sample-emails');
  const { verifyUnsubscribeToken } = await import('../lib/email/unsubscribe');

  const samples = buildSampleEmails({
    appUrl: 'https://sales.scalepods.tech',
    workspaceId: '11111111-2222-3333-4444-555555555555',
    workspaceName: 'ScalePods',
    toEmail: 'owner@example.com',
  });
  const keys = samples.map((s) => s.key);
  const expected = [
    'campaign',
    'ticket_new_team',
    'ticket_received',
    'ticket_status_customer',
    'ticket_reply_customer',
    'ticket_status_team',
    'ticket_reply_team',
    'ticket_customer_reply_team',
    'reply_positive',
    'reply_negative',
    'reply_ooo',
    'inbox_disconnected',
    'webhook_paused',
    'recipient_verify',
    'daily_digest',
    'heartbeat_down',
  ];
  for (const k of expected) check(`sample present: ${k}`, keys.includes(k), keys);
  check('every subject starts with [Sample]', samples.every((s) => s.subject.startsWith(SAMPLE_PREFIX)), samples.map((s) => s.subject));
  check('every sample has html', samples.every((s) => s.html.length > 50));

  const campaign = samples.find((s) => s.key === 'campaign')!;
  const m = campaign.html.match(/\/api\/email\/unsubscribe\?token=([A-Za-z0-9_.-]+)/);
  check('campaign sample has an unsubscribe link', Boolean(m));
  const verified = m ? verifyUnsubscribeToken(m[1]) : null;
  check('campaign unsubscribe token is a test token (suppresses nobody)', verified?.isTest === true, verified);
  check('campaign token names no lead or campaign', !verified?.leadId && !verified?.campaignId, verified);

  const route = fs.readFileSync(path.resolve(__dirname, '../app/api/email/admin/samples/route.ts'), 'utf8');
  check('route sends only to the admin address', /const to = String\(admin\.email/.test(route) && !/request\.json\(\)/.test(route) && !/formData\(\)/.test(route));
  check('route is admin-gated', /withAdminAction/.test(route));

  const unsub = fs.readFileSync(path.resolve(__dirname, '../app/api/email/unsubscribe/route.ts'), 'utf8');
  const testBranch = unsub.indexOf('if (verified.isTest)', unsub.indexOf('export async function POST'));
  const writeAt = unsub.indexOf('recordWorkspaceUnsubscribe(admin');
  check('unsubscribe POST returns early for test tokens before any write', testBranch > 0 && writeAt > testBranch);

  if (failures > 0) {
    console.log(`${failures} failure(s)`);
    process.exit(1);
  }
  console.log('ALL_SAMPLE_EMAIL_TESTS_PASS');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
