/**
 * Offline checks for what a campaign email looks like when it leaves: line breaks, plain emails,
 * links shown as words, and what the app keeps of it.
 * Run: npx tsx scripts/test_email_outgoing.ts
 */
import assert from 'node:assert/strict';
import { editableTextToHtml, renderSafeEmailTemplate } from '../lib/email/body-composer';
import { finishOutgoingBody, keepLineBreaks, plainEmail, storedCopy } from '../lib/email/outgoing-body';
import { applyUnsubscribeBodyAndFooter } from '../lib/email/unsubscribe';
import { htmlToPlainText } from '../lib/email/html-to-text';

const UNSUB = 'https://sales.scalepods.tech/api/email/unsubscribe?token=abc.def';
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log('ok', name);
};

/** The same steps a campaign send takes. */
function send(template: string, plain: boolean, footer = true) {
  let { body } = renderSafeEmailTemplate({
    subjectTemplate: 's',
    bodyTemplate: template,
    lead: { first_name: 'Tony', company: 'Acme & Sons', website: 'acme.example' },
    sender: { display_name: 'Naveen R', sender_first_name: 'Naveen', sender_last_name: 'R' },
    unsubscribeUrl: UNSUB,
  });
  body = keepLineBreaks(body);
  body = applyUnsubscribeBodyAndFooter({ body, isHtml: true, unsubscribeUrl: UNSUB, shouldAppendFallbackFooter: footer });
  return finishOutgoingBody(body, plain);
}

const typed = editableTextToHtml(
  'Hi {{first_name}},\n\nI saw {{company}}. Up to 30% slips away.\n\nbest regards,\n{{signature}}\n\nIf you prefer not to get more, click here to [unsubscribe]({{unsubscribe_url}})'
);

check('a plain email keeps the typed layout and shows the link as a word', () => {
  const out = send(typed, true);
  assert.equal(out.isHtml, true);
  assert.equal(
    out.body,
    '<div dir="ltr">Hi Tony,<br><br>I saw Acme &amp; Sons. Up to 30% slips away.<br><br>best regards,<br>Naveen R<br><br>' +
      `If you prefer not to get more, click here to <a href="${UNSUB}">unsubscribe</a></div>`
  );
});

check('its text copy has the same paragraphs, with no extra blank lines', () => {
  const text = htmlToPlainText(send(typed, true).body);
  assert.ok(text.startsWith('Hi Tony,\n\nI saw Acme & Sons.'));
  assert.doesNotMatch(text, /\n\n\n/);
  assert.match(text, /click here to unsubscribe \(https:/);
});

check('the footer link is a word in a plain email too', () => {
  const out = send('<p>Hi {{first_name}}</p>', true);
  assert.match(out.body, /Don&#39;t|Don't/);
  assert.match(out.body, />Unsubscribe<\/a>\./);
});

check('with no worded link a plain email goes as text only', () => {
  const out = send('<p>Hi {{first_name}},</p>\n<p>See https://acme.example/a?b=1&amp;c=2</p>', true, false);
  assert.equal(out.isHtml, false);
  assert.equal(out.body, 'Hi Tony,\n\nSee https://acme.example/a?b=1&c=2');
});

check('a plain email drops styling and pictures but keeps lists', () => {
  const out = plainEmail('<p style="color:red"><b>Two</b> things:</p><ul><li>one</li><li>two</li></ul><img src="https://x.example/a.png" alt="logo">');
  assert.deepEqual(out, { body: 'Two things:\n\n- one\n- two', isHtml: false });
});

check('text typed in angle brackets or as code stays text', () => {
  const out = plainEmail('<p>a &lt;script&gt;alert(1)&lt;/script&gt; <a href="https://x.example">link</a></p>');
  assert.doesNotMatch(out.body, /<script/);
  assert.match(out.body, /&lt;script&gt;/);
});

check('plain lines beside a list keep their breaks in a formatted email', () => {
  const out = keepLineBreaks('Hi,\nfirst line\n\n<ul>\n<li>one</li>\n</ul>\n\nThanks\nNaveen');
  assert.equal(out, 'Hi,<br />\nfirst line<br />\n<br />\n'.replace(/<br \/>\n<br \/>\n$/, '') + '\n\n<ul>\n<li>one</li>\n</ul>\n\nThanks<br />\nNaveen');
  assert.equal(keepLineBreaks('<p>a</p>\n<p>b</p>'), '<p>a</p>\n<p>b</p>');
  assert.equal(keepLineBreaks('a\n\nb'), 'a<br />\n<br />\nb');
});

check('a formatted email keeps its paragraphs and fits wide pictures', () => {
  const out = send('<p>Hi <strong>{{first_name}}</strong></p><img src="https://x.example/a.png" alt="chart" />', false);
  assert.equal(out.isHtml, true);
  assert.match(out.body, /<p>Hi <strong>Tony<\/strong><\/p><img style="max-width:100%;height:auto" src=/);
});

check('the app keeps the sent HTML and a readable text copy', () => {
  const out = send(typed, true);
  const kept = storedCopy(out.body, out.isHtml);
  assert.equal(kept.body_html, out.body);
  assert.ok(kept.body_text.startsWith('Hi Tony,\n\nI saw'));
  assert.ok(kept.body_text.endsWith('click here to unsubscribe'), kept.body_text);
  const text = storedCopy('a\n\nb <c@d.example>', false);
  assert.equal(text.body_html, '<p>a<br/><br/>b &lt;c@d.example&gt;</p>');
  assert.equal(text.body_text, 'a\n\nb <c@d.example>');
});

console.log(`\n${passed} checks passed`);
