require('tsx/cjs');
const assert = require('assert');
const { EMAIL_GUIDE_STEPS, getNextIncompleteEmailStep, getEmailGuidePrimaryLabel, getEmailGuideStep } = require('../lib/email/guide/steps.ts');
let pass = 0;
const base = () => ({
  inboxes: { total: 1, active: 1, needsAttention: 0 },
  campaigns: { total: 0, withSteps: 0, withInboxes: 0, active: 0 },
  leads: { total: 0 }, dns: {}, unibox: {}, manual: {},
});
function done(id) { return (s) => s; }
// Build a status by forcing isComplete via a proxy on steps
const status = base();
const completeIds = new Set();
const orig = EMAIL_GUIDE_STEPS.map((s) => s.isComplete);
EMAIL_GUIDE_STEPS.forEach((s) => { s.isComplete = () => completeIds.has(s.id); });

completeIds.add('connect-inbox');
assert.equal(getNextIncompleteEmailStep('connect-inbox', status).id, EMAIL_GUIDE_STEPS[1].id); pass++;
completeIds.add(EMAIL_GUIDE_STEPS[1].id);
assert.equal(getNextIncompleteEmailStep('connect-inbox', status).id, EMAIL_GUIDE_STEPS[2].id); pass++;
// wraps to earlier incomplete step
EMAIL_GUIDE_STEPS.slice(2).forEach((s) => completeIds.add(s.id));
completeIds.delete('connect-inbox');
assert.equal(getNextIncompleteEmailStep('unibox-ai', status).id, 'connect-inbox'); pass++;
completeIds.add('connect-inbox');
assert.equal(getNextIncompleteEmailStep('unibox-ai', status), null); pass++;
EMAIL_GUIDE_STEPS.forEach((s, i) => { s.isComplete = orig[i]; });

const inbox = getEmailGuideStep('connect-inbox');
const st2 = base(); st2.inboxes.needsAttention = 2;
assert.equal(getEmailGuidePrimaryLabel(inbox, st2, 'Connect Google'), 'Reconnect inbox'); pass++;
assert.equal(getEmailGuidePrimaryLabel(inbox, base(), 'Connect Google'), 'Connect Google'); pass++;
assert.equal(getEmailGuidePrimaryLabel(inbox, null, null), inbox.actionLabel); pass++;
const camp = getEmailGuideStep('create-campaign');
const st3 = base(); st3.campaigns.withSteps = 1;
assert.equal(getEmailGuidePrimaryLabel(camp, st3, null), 'Assign a sending inbox'); pass++;
console.log(`${pass}/8 passed`);
