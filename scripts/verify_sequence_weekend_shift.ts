/**
 * Weekend handling for sequence steps:
 *  - weekends off: a wait that ends on Sat/Sun sends on the next allowed day and is flagged
 *  - weekends on: the same wait sends on Saturday with no flag
 */
import { previewSequenceSendDays, computeNextSendAt, getLocalParts } from '../lib/email/schedule-engine';

let failures = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name}`, detail ?? '');
  }
}

const tz = 'Asia/Kolkata';
// Thursday 17 Dec 2026, 10:00 IST
const thursday = new Date('2026-12-17T04:30:00Z');
const steps = [
  { step_order: 1, schedule_mode: 'relative' as const, delay_days: 0, delay_hours: 0 },
  { step_order: 2, schedule_mode: 'relative' as const, delay_days: 2, delay_hours: 0 },
  { step_order: 3, schedule_mode: 'relative' as const, delay_days: 1, delay_hours: 0 },
];
const weekdaysOnly = { timezone: tz, send_days: ['mon', 'tue', 'wed', 'thu', 'fri'], send_window_start: '09:00', send_window_end: '17:00' };
const allDays = { ...weekdaysOnly, send_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] };

const off = previewSequenceSendDays(steps, weekdaysOnly, thursday);
check('weekends off: step 1 sends Thursday', off[0].sendWeekday === 'thu' && !off[0].moved, off[0]);
check('weekends off: step 2 wait ends Saturday', off[1].waitEndsWeekday === 'sat', off[1]);
check('weekends off: step 2 moves to Monday', off[1].sendWeekday === 'mon' && off[1].moved && off[1].movedOffWeekend, off[1]);
check('weekends off: note names Saturday and Monday', /Saturday/.test(off[1].note || '') && /Monday/.test(off[1].note || ''), off[1].note);
check('weekends off: step 3 follows Monday send (Tuesday)', off[2].sendWeekday === 'tue' && !off[2].moved, off[2]);

// The preview must agree with the real dispatcher maths
const realStep2 = computeNextSendAt({ step: steps[1] as any, campaign: weekdaysOnly, referenceTime: off[0].sendAt });
check('preview matches computeNextSendAt', realStep2.getTime() === off[1].sendAt.getTime());
check('real send lands on Monday', getLocalParts(realStep2, tz).weekday === 'mon');

const on = previewSequenceSendDays(steps, allDays, thursday);
check('weekends on: step 2 sends Saturday', on[1].sendWeekday === 'sat' && !on[1].moved, on[1]);
check('weekends on: no notes', on.every((p) => !p.moved && p.note === null));

// Starting on a Saturday with weekends off: first email waits until Monday
const saturday = new Date('2026-12-19T05:00:00Z');
const satStart = previewSequenceSendDays(steps, weekdaysOnly, saturday);
check('saturday start: first email moves to Monday', satStart[0].moved && satStart[0].sendWeekday === 'mon', satStart[0]);
check('saturday start: note talks about starting', /Starting on Saturday/.test(satStart[0].note || ''), satStart[0].note);

// Step order given out of order is sorted
const shuffled = previewSequenceSendDays([steps[2], steps[0], steps[1]], weekdaysOnly, thursday);
check('sorted by step_order', shuffled.map((p) => p.step_order).join(',') === '1,2,3');

if (failures > 0) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log('ALL_SEQUENCE_WEEKEND_SHIFT_TESTS_PASS');
