// What the 28 Dec screen check found: "[]" shown as a phone number, and a WhatsApp campaign's "sent"
// line labelled email. Run: npx tsx scripts/test_screen_check_fixes.cjs
const assert = require('node:assert/strict');
const { shownPhone } = require('../lib/leads/shown-phone.ts');

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

test('an empty list written as text is not a phone number', () => {
  for (const v of ['[]', ' [] ', '{}', '-', 'N/A', '', null, undefined, []]) assert.equal(shownPhone(v), null);
});
test('real numbers are kept as typed', () => {
  for (const v of ['+91 90000 00000', '555 0123', "['+910000000000']"]) assert.equal(shownPhone(v), v);
});
console.log(`${passed} passed`);
