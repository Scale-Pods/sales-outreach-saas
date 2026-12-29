// The paid email check in the upload window runs only when its box is on screen, ticked and affordable.
// Run: npx tsx scripts/test_upload_email_check.cjs
const assert = require('node:assert/strict');
const { emailsToCheck, checkCost, uploadCheck } = require('../lib/leads/upload-check.ts');

const leads = [
  { email: 'A@example.com' },
  { email: 'a@example.com ' },
  { email: 'b@example.com' },
  { phone: '+910000000000' },
  { email: '910000000001@phone.invalid' },
];
const rate = 0.36;
let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

test('counts each address once and skips phone-only rows', () => assert.equal(emailsToCheck(leads), 2));
test('cost is rounded to two decimals', () => assert.equal(checkCost(5, rate), 1.8));
test('unticked never runs', () => assert.equal(uploadCheck(leads, { ticked: false, rate, balance: 100 }).run, false));
test('ticked and affordable runs', () => assert.equal(uploadCheck(leads, { ticked: true, rate, balance: 100 }).run, true));
test('ticked without enough credits does not run', () => assert.equal(uploadCheck(leads, { ticked: true, rate, balance: 0.5 }).run, false));
test('ticked with no email addresses does not run', () =>
  assert.equal(uploadCheck([{ phone: '+910000000000' }], { ticked: true, rate, balance: 100 }).run, false));
console.log(`${passed} passed`);
