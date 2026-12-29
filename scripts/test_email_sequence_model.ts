/** Checks the email sequence editor's facts. Run: npx tsx scripts/test_email_sequence_model.ts */
import assert from 'node:assert/strict';
import { bodyStats, firstChoice, inboxLine, sequenceIssues, stepDays, type ModelCampaign, type ModelStep } from '../components/email/sequence/sequence-model';
import { reorderStepContent } from '../lib/email/step-reorder';

let passed = 0;
const ok = (name: string, fn: () => void) => {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
};

const step = (o: Partial<ModelStep> = {}): ModelStep => ({
    step_order: 1,
    schedule_mode: 'relative',
    delay_days: 0,
    delay_hours: 0,
    variants: [{ subject: 'Hello', body: '<p>Hi {{first_name}}</p>', weight: 100 }],
    ...o,
});
const campaign = (o: Partial<ModelCampaign> = {}): ModelCampaign => ({
    status: 'draft',
    timezone: 'Asia/Kolkata',
    send_days: ['mon', 'tue', 'wed', 'thu', 'fri'],
    send_window_start: '09:00',
    send_window_end: '17:00',
    assigned_account_ids: ['a'],
    steps: [step(), step({ step_order: 2, delay_days: 2, variants: [{ subject: '', body: '<p>Bump</p>', weight: 100 }] })],
    ...o,
});
const inbox = { id: 'a', is_active: true, status: 'active', connection_status: 'connected' };
const texts = (c: ModelCampaign, inboxes = [inbox], leads: number | null = 10) => sequenceIssues(c, inboxes, leads).map((i) => i.text);

ok('a complete campaign has nothing to fix, and a follow-up may have no subject', () => assert.deepEqual(texts(campaign()), []));
ok('no inbox and no leads are both reported, to fix', () => {
    const issues = sequenceIssues(campaign({ assigned_account_ids: [] }), [inbox], 0);
    assert.deepEqual(issues.map((i) => [i.level, i.target.kind]), [['fix', 'inboxes'], ['fix', 'leads']]);
});
ok('a chosen inbox that is paused or needs reconnecting does not count', () => {
    for (const bad of [{ ...inbox, is_active: false }, { ...inbox, connection_status: 'needs_reconnect' }, { ...inbox, status: 'needs_reconnect' }]) {
        assert.deepEqual(texts(campaign(), [bad]), ['None of the chosen inboxes is on and connected']);
    }
});
ok('nothing is claimed about leads or inboxes while they load', () => assert.deepEqual(sequenceIssues(campaign(), null, null), []));
ok('empty first subject and empty body are things to check', () => {
    const c = campaign({ steps: [step({ variants: [{ subject: ' ', body: '<p><br></p>', weight: 100 }] })] });
    assert.deepEqual(texts(c), ['Step 1: no subject line', 'Step 1: the email is empty']);
});
ok('a version that is switched off is not checked, each live one is', () => {
    const off = campaign({ steps: [step({ variants: [{ subject: 'A', body: 'x', weight: 100 }, { subject: '', body: '', weight: 0 }] })] });
    assert.deepEqual(texts(off), []);
    const on = campaign({ steps: [step({ variants: [{ subject: 'A', body: 'x', weight: 50 }, { subject: 'B', body: '', weight: 50 }] })] });
    assert.deepEqual(texts(on), ['Step 1, version B: the email is empty']);
});
ok('a past date and hours outside the campaign stop the start', () => {
    const c = campaign({ steps: [step({ schedule_mode: 'exact', exact_send_at: '2020-01-01T10:00:00Z' }), step({ step_order: 2, schedule_mode: 'window', allowed_days: ['sat'], window_start: '09:00', window_end: '10:00' })] });
    assert.deepEqual(sequenceIssues(c, [inbox], 5).map((i) => i.level), ['fix', 'fix']);
});
ok('days count up with each wait, and stop at a fixed date', () => {
    assert.deepEqual(stepDays([step(), step({ delay_days: 2 }), step({ delay_days: 1, delay_hours: 12 })]), [1, 3, 4]);
    assert.deepEqual(stepDays([step(), step({ schedule_mode: 'exact' }), step({ delay_days: 1 })]), [1, null, null]);
});
ok('spintax shows its first option and variables are left alone', () => {
    assert.equal(firstChoice('{Hi|Hello} {{first_name}}, {{RANDOM | quick one | a question}}'), 'Hi {{first_name}}, quick one');
    assert.equal(firstChoice('{{first_name | "there"}}'), '{{first_name | "there"}}');
});
ok('the inbox line fills a sample lead and reads links as their text', () => {
    const line = inboxLine('For {{company}}', '<p>Hi {{first_name}},</p><p>See <a href="https://x.com">this</a>.</p>');
    assert.equal(line.subject, 'For Acme Global');
    assert.equal(line.snippet, 'Hi Alex, See this.');
});
ok('words, links and pictures are counted, not the unsubscribe link', () => {
    const s = bodyStats('<p>One two <a href="https://a.com">three</a> https://b.com</p><p><a href="{{unsubscribe_url}}">Unsubscribe</a></p><img src="https://c.com/i.png" alt="x">');
    assert.equal(s.links, 2);
    assert.equal(s.images, 1);
    assert.ok(s.words >= 4 && s.words <= 6, String(s.words));
});
ok('re-ordering moves the email and keeps each place’s timing', () => {
    const steps = [
        { id: '1', step_order: 1, delay_days: 0, variants: ['a'], text_only: true },
        { id: '2', step_order: 2, delay_days: 2, variants: ['b'], text_only: false },
        { id: '3', step_order: 3, delay_days: 5, variants: ['c'], text_only: false },
    ];
    const out = reorderStepContent(steps, ['3', '1', '2'])!;
    assert.deepEqual(out.map((s) => [s.id, s.delay_days, s.variants[0], s.text_only]), [['1', 0, 'c', false], ['2', 2, 'a', true], ['3', 5, 'b', false]]);
    assert.equal(reorderStepContent(steps, ['1', '1', '2']), null);
    assert.equal(reorderStepContent(steps, ['1', '2']), null);
    assert.equal(reorderStepContent(steps, ['1', '2', '9']), null);
    assert.equal(reorderStepContent(steps, 'nope'), null);
});

console.log(`\n${passed} checks passed`);
