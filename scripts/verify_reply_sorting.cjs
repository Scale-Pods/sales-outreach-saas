/**
 * Reply sorting: list and service footers never count as an opt-out, no-reply
 * senders with a prefix are system mail, and short interested replies move the
 * lead's stage from 0.5 confidence.
 * Run: SUPABASE_URL=https://fake.supabase.co node scripts/verify_reply_sorting.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');

delete process.env.GEMINI_API_KEY;
delete process.env.OPENROUTER_API_KEY;
delete process.env.OPENAI_API_KEY;
global.fetch = async () => { throw new Error('no network in this test'); };

const { detectSystemMail, removeListFooterText } = require(path.join(root, 'lib/email/system-mail.ts'));
const { hasExplicitOptOutPhrase, evaluateOptOutSuppressionGate } = require(path.join(root, 'lib/email/reply-suppression.ts'));
const { classifyUniboxMessage } = require(path.join(root, 'lib/email/decision-engine.ts'));
const { heuristicTriageReply } = require(path.join(root, 'lib/email/reply-classifier.ts'));
const { presyncCrmMinConfidence } = require(path.join(root, 'lib/email/supabase-reply-sync.ts'));

let ok = 0;
const t = async (name, fn) => { await fn(); ok++; console.log('ok', name); };

// Footers in the shape seen on real inbound mail (addresses and tokens made up).
const googleFooter = 'Animate your images in 3 easy steps. Note that some features might not be deployed by your organization. If you don’t want to receive such emails in the future, please unsubscribe herehttps://myaccount.example.com/communication-preferences/unsubscribe/gt/AAA111';
const serviceFooter = 'Your project is depleting its Disk IO Budget.\nThe Example team\n----------------------------------------\nExample Inc, 1 Main St, Dover, USA Unsubscribe: https://subscriptions.example.com/unsubscribe?m=1.abc';
const alertFooter = 'Inbox naveen@example.com disconnected. Stop these alerts: https://app.example.com/api/email/notifications/unsubscribe?token=abc';
const groupFooter = 'Thanks, sounds good.\n\nYou received this message because you are subscribed to the Sales group.\nTo unsubscribe from this group and stop receiving emails from it, send an email to sales+unsubscribe@groups.example.com.';

(async () => {
  await t('service and list footers leave no opt-out wording', () => {
    for (const body of [googleFooter, serviceFooter, alertFooter, groupFooter]) {
      assert.doesNotMatch(removeListFooterText(body), /unsubscribe|opt[\s-]?out/i, body);
      assert.strictEqual(hasExplicitOptOutPhrase(body).matched, false, body);
    }
  });

  await t('a person asking to opt out still counts', () => {
    for (const body of ['Unsubscribe', 'Please unsubscribe me.', 'Remove me from your list please', 'Opt out', 'Unsubscribe me please. More at https://acme.example.com']) {
      assert.strictEqual(hasExplicitOptOutPhrase(body).matched, true, body);
    }
  });

  await t('the opt-out gate refuses a footer-only "unsubscribe" even at 0.99', () => {
    assert.strictEqual(evaluateOptOutSuppressionGate({ crmIntent: 'unsubscribe', confidence: 0.99, inboundBody: serviceFooter }).allowed, false);
    assert.strictEqual(evaluateOptOutSuppressionGate({ crmIntent: 'unsubscribe', confidence: 0.99, inboundBody: 'Unsubscribe' }).allowed, true);
  });

  await t('no-reply senders with a prefix are system mail', () => {
    for (const from of ['workspace-noreply@google.com', 'drive-shares-dm-noreply@google.com', 'google-noreply@google.com', 'billing.no-reply@acme.com', 'no-reply@razorpay.com']) {
      assert.strictEqual(detectSystemMail({ fromEmail: from, subject: 'Hello' }).isSystem, true, from);
    }
    for (const from of ['noreen@acme.com', 'replies@acme.com', 'sam.reply@acme.com']) {
      assert.strictEqual(detectSystemMail({ fromEmail: from, subject: 'Re: idea' }).isSystem, false, from);
    }
  });

  await t('a human reply with a group footer is not sorted as unsubscribe (no AI key, rules only)', async () => {
    const res = await classifyUniboxMessage({ fromEmail: 'sam@acme.com', subject: 'Re: pricing', body: groupFooter });
    assert.notStrictEqual(res.crm_intent, 'unsubscribe');
    assert.strictEqual(res.is_unsubscribe_intent, false);
    const res2 = await classifyUniboxMessage({ fromEmail: 'sam@acme.com', subject: 'Re: pricing', body: 'Please unsubscribe me' });
    assert.strictEqual(res2.crm_intent, 'unsubscribe');
    assert.strictEqual(heuristicTriageReply({ inboundBody: groupFooter }).crm_intent === 'unsubscribe', false);
    assert.strictEqual(heuristicTriageReply({ inboundBody: 'unsubscribe' }).crm_intent, 'unsubscribe');
  });

  await t('open stages move from 0.5, closing stages keep 0.7', () => {
    for (const s of ['interested', 'question', 'meeting_booked', 'out_of_office']) assert.strictEqual(presyncCrmMinConfidence(s), 0.5, s);
    for (const s of ['not_interested', 'wrong_person', 'lead', null]) assert.strictEqual(presyncCrmMinConfidence(s), 0.7, String(s));
  });

  console.log(`\n${ok}/6 reply sorting checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
