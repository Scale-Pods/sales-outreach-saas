/**
 * Offline checks for the test email: what the preview renders is what a send uses.
 * Run: npx tsx scripts/test_test_email_build.ts
 */
import assert from 'node:assert/strict';
import { buildTestEmail, testSampleLead, type TestEmailOptions } from '../lib/email/test-send-build';

const campaign = { name: 'Spring outreach', text_only_first_touch: false, insert_unsubscribe_header: true, append_unsubscribe_footer: true, include_physical_address: false };
const account = { email: 'sam@sender.test', display_name: 'Sam Taylor', sender_first_name: 'Sam', signature_html: 'Sam, Acme' };
const lead = testSampleLead({ first_name: 'Priya', company: 'Globex', custom_variables: { icebreaker: 'Nice launch', unsubscribe_url: 'https://evil.test' } }, 'me@team.test');
const base: TestEmailOptions = { stepOrder: 1, subject: 'Hi {{first_name}}', body: '{Hello|Hey|Hi there|Good day|Howdy} {{first_name}} at {{company}}.\n{{icebreaker}}\n{{signature}}', seed: 7 };
const build = (o: Partial<TestEmailOptions> = {}, c: Record<string, unknown> = {}, address = '1 Test Street') =>
  buildTestEmail({ campaign: { ...campaign, ...c }, account, physicalAddress: address, lead, unsubscribeUrl: 'https://app.test/u?t=1', options: { ...base, ...o } });

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log('ok', name);
};

check('fills values, signature and line breaks', () => {
  const out = build();
  assert.equal(out.subject, 'Hi Priya');
  assert.match(out.body, /Priya at Globex\./);
  assert.match(out.body, /Nice launch<br \/>/);
  assert.match(out.body, /Sam, Acme/);
  assert.equal(out.isHtml, true);
});
check('the same seed gives the same words', () => {
  assert.equal(build().body, build().body);
  const seen = new Set(Array.from({ length: 40 }, (_, i) => build({ seed: i + 1 }).body));
  assert.ok(seen.size > 1, 'other seeds pick other spintax');
});
check('lead data cannot set the unsubscribe link', () => {
  assert.doesNotMatch(build({ body: '{{unsubscribe_url}}' }).body, /evil/);
  assert.equal(lead.custom_variables.unsubscribe_url, undefined);
});
check('unsubscribe header and footer follow the campaign, and a test can change them', () => {
  const on = build();
  assert.ok(on.listUnsubscribe);
  assert.match(on.body, /app\.test\/u/);
  const off = build({ unsubscribeHeader: false, unsubscribeFooter: false });
  assert.equal(off.listUnsubscribe, null);
  assert.doesNotMatch(off.body, /app\.test\/u/);
  assert.equal(build({}, { insert_unsubscribe_header: false }).listUnsubscribe, null);
});
check('postal address only when asked', () => {
  assert.doesNotMatch(build().body, /1 Test Street/);
  assert.match(build({ includeAddress: true }).body, /1 Test Street/);
  assert.match(build({}, { include_physical_address: true }).body, /1 Test Street/);
});
check('plain email: from the step, the first-touch setting or the choice', () => {
  for (const out of [build({ stepTextOnly: true }), build({}, { text_only_first_touch: true }), build({ format: 'text' })]) {
    assert.equal(out.plain, true);
    // bare bones: the unsubscribe word is a link, nothing is styled
    assert.match(out.body, /<a href="https:\/\/app\.test\/u[^"]*">Unsubscribe<\/a>/);
    assert.doesNotMatch(out.body, /style=|<img|<p[ >]/);
  }
  // no link with words of its own: it goes as text only
  const text = build({ stepTextOnly: true, unsubscribeFooter: false });
  assert.equal(text.isHtml, false);
  assert.doesNotMatch(text.body, /<br|<div|<a /);
  assert.equal(build({ format: 'html' }, { text_only_first_touch: true }).plain, false);
  assert.equal(build({ stepOrder: 2 }, { text_only_first_touch: true }).plain, false);
});
check('a follow-up with no subject replies to the first one', () => {
  assert.equal(build({ stepOrder: 2, subject: '', firstSubject: 'Quick question, {{first_name}}' }).subject, 'Re: Quick question, Priya');
  assert.equal(build({ subject: '' }).subject, 'Spring outreach');
});
check('the [Test] mark is optional', () => {
  assert.equal(build({ markAsTest: true }).subject, '[Test] Hi Priya');
});
check('oversized or odd sample data is cut down', () => {
  const big = testSampleLead({ first_name: 'x'.repeat(5000), custom_variables: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, 'v'])) }, 'a@b.test');
  assert.equal(big.first_name.length, 500);
  assert.equal(Object.keys(big.custom_variables).length, 40);
  assert.equal(testSampleLead('nonsense', 'a@b.test').first_name, '');
});
console.log(`\n${passed} checks passed`);
