// Lead data stays text inside outgoing emails, and backend error text stays on the server.
import assert from 'assert';
import { renderSafeEmailTemplate } from '../lib/email/body-composer';
import { htmlToPlainEmail } from '../lib/email/unsubscribe';
import { publicMessage } from '../lib/email/public-message';

const lead = {
  email: 'a@b.co',
  first_name: '<a href="https://evil.example">click</a>',
  company: 'Smith & Sons <img src=https://evil.example/p.gif>',
  website: 'acme.io?a=1&b=2',
  custom_variables: { note: '" onmouseover="x' },
};
const { subject, body } = renderSafeEmailTemplate({
  subjectTemplate: 'Hi {{company}}',
  bodyTemplate: '<p>Hi {{first_name}} at {{company}} ({{note}}) <a href="{{website}}">site</a></p>',
  lead,
  unsubscribeUrl: 'https://app.example/api/email/unsubscribe?token=x',
});
assert(!/<img|href="https:\/\/evil/.test(body), body);
assert(body.includes('&lt;a href=&quot;https://evil.example&quot;&gt;click&lt;/a&gt;'), body);
assert(body.includes('<a href="https://acme.io?a=1&amp;b=2">site</a>'), body);
assert(subject.startsWith('Hi Smith & Sons <img'), 'the subject is plain text and is left as written');
const plain = htmlToPlainEmail('<p>Smith &amp; Sons &lt;x&gt; said &quot;hi&quot;<br />bye</p>');
assert(plain.includes('Smith & Sons <x> said "hi"\nbye'), JSON.stringify(plain));

for (const hidden of [
  'duplicate key value violates unique constraint "x_pkey"',
  'relation "public.leads" does not exist',
  'OpenAI request failed: {"error":{"message":"bad"}}',
  'connect ECONNREFUSED 10.0.0.1:5432',
  'fetch failed',
]) assert.strictEqual(publicMessage(new Error(hidden), 'Try again'), 'Try again', hidden);
assert.strictEqual(publicMessage(new Error('Please enter a valid subdomain (e.g. track.yourdomain.com)'), 'x'), 'Please enter a valid subdomain (e.g. track.yourdomain.com)');
console.log('ok email security fixes');
