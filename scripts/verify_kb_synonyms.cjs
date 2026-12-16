/**
 * Knowledge base search understands everyday synonyms, without letting them outrank exact words.
 * Run: node scripts/verify_kb_synonyms.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const { selectKnowledgeBase } = require(path.join(path.resolve(__dirname, '..'), 'lib/email/kb-retrieval.ts'));

const filler = (topic) => `# ${topic}\n\n` + `Our ${topic.toLowerCase()} team works hard on many things every single day, across regions and time zones. `.repeat(12);
const kb = [
  '# Pricing\n\nStarter is $49 per month per inbox. Growth is $99 per month with unlimited warmup.',
  '# Refund policy\n\nIf you are unhappy within 14 days we return the full amount, no questions asked.',
  '# Integrations\n\nWorks with HubSpot, Salesforce and Pipedrive out of the box.',
  '# Security\n\nWe are SOC2 Type II audited and GDPR ready. Data is encrypted at rest.',
  '# Onboarding\n\nA specialist does the setup with you in a 30 minute session.',
  '# Contract terms\n\nMonthly plans can be stopped any time; annual plans renew yearly.',
  filler('Engineering'), filler('Culture'), filler('Hiring'), filler('Roadmap'), filler('History'), filler('Offices'),
].join('\n\n');
const files = [{ filename: 'kb.md', extracted_text: kb }];
const top = (latest) => selectKnowledgeBase(files, { latest }, { budgetChars: 400, wholeLimitChars: 100, maxChunks: 2 }).text;

const cases = [
  ['How much does it cost for 5 inboxes?', /Starter is \$49/],
  ['Can I get a reimbursement if it does not work out?', /return the full amount/],
  ['Do you connect with our CRM via API?', /HubSpot, Salesforce/],
  ['Is it compliant with our privacy rules?', /SOC2 Type II/],
  ['How long is the implementation?', /specialist does the setup/],
  ['Is there a lock in commitment?', /annual plans renew/],
];
let ok = 0;
for (const [q, want] of cases) {
  const text = top(q);
  assert.match(text, want, `query "${q}" got:\n${text}`);
  ok++;
  console.log('ok', q);
}
// Exact word still wins over a synonym match.
const exact = selectKnowledgeBase(
  [{ filename: 'a.md', extracted_text: '# A\n\nOur fees are listed on the site.\n\n# B\n\nThe price is $10.\n\n' + filler('Other') + filler('More') }],
  { latest: 'what is the price' },
  { budgetChars: 120, wholeLimitChars: 50, maxChunks: 1 }
).text;
assert.match(exact, /\$10/);
assert.doesNotMatch(exact, /fees are listed/);
ok++;
console.log('ok exact word ranks above its synonym');
console.log(`${ok}/7 synonym checks passed`);
