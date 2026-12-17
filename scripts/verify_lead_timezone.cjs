/**
 * Lead timezones: inference from country/state/city/location/phone, import
 * header mapping, merge rules, and per-lead schedules.
 * Run: node scripts/verify_lead_timezone.cjs
 */
require('tsx/cjs');
const path = require('path');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
const tz = require(path.join(root, 'lib/email/lead-timezone.ts'));
const { autoMapImportHeaders } = require(path.join(root, 'lib/email/lead-importer.ts'));
const { mergeImportedLead } = require(path.join(root, 'lib/email/lead-merge.ts'));
const { stepOneNextSendAtForLead } = require(path.join(root, 'lib/email/lead-schedule.ts'));

let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log('ok', name); };
const infer = (input) => tz.inferTimezone(input)?.timezone || null;

t('country names and codes', () => {
  assert.strictEqual(infer({ country: 'India' }), 'Asia/Kolkata');
  assert.strictEqual(infer({ country: 'usa' }), 'America/New_York');
  assert.strictEqual(infer({ country: 'Germany' }), 'Europe/Berlin');
  assert.strictEqual(infer({ country: 'GB' }), 'Europe/London');
  assert.strictEqual(infer({ country: 'Atlantis' }), null);
});

t('state and city beat the country default', () => {
  assert.strictEqual(infer({ country: 'US', state: 'Texas' }), 'America/Chicago');
  assert.strictEqual(infer({ state: 'CA' }), 'America/Los_Angeles');
  assert.strictEqual(infer({ country: 'Canada', state: 'BC' }), 'America/Vancouver');
  assert.strictEqual(infer({ city: 'Toronto', state: 'ON', country: 'Canada' }), 'America/Toronto');
  // A city that exists elsewhere does not override the stated country.
  assert.strictEqual(infer({ city: 'Perth', country: 'GB' }), 'Europe/London');
});

t('free-text location', () => {
  assert.strictEqual(infer({ location: 'San Francisco, CA' }), 'America/Los_Angeles');
  assert.strictEqual(infer({ location: 'Bengaluru, Karnataka, India' }), 'Asia/Kolkata');
});

t('phone country code as a last resort', () => {
  assert.strictEqual(infer({ phone: '+44 20 7946 0000' }), 'Europe/London');
  assert.strictEqual(infer({ phone: '+1 415 555 0100' }), null, '+1 spans many zones');
});

t('explicit timezone in any common form', () => {
  assert.strictEqual(tz.normalizeTimezoneInput('america/los_angeles'), 'America/Los_Angeles');
  assert.strictEqual(tz.normalizeTimezoneInput('PST'), 'America/Los_Angeles');
  assert.strictEqual(tz.normalizeTimezoneInput('UTC+5:30'), 'Asia/Kolkata');
  assert.strictEqual(tz.normalizeTimezoneInput('gmt-5'), 'Etc/GMT+5');
  assert.strictEqual(tz.normalizeTimezoneInput('Not/AZone'), null);
});

t('lead rows read custom fields and keep stored timezones', () => {
  const r = tz.resolveLeadTimezone({ custom_fields: { city: 'New York', country: 'United States' } });
  assert.deepStrictEqual([r.timezone, r.source], ['America/New_York', 'city']);
  const stored = tz.resolveLeadTimezone({ timezone: 'Asia/Tokyo', timezone_source: 'manual', country: 'US' });
  assert.deepStrictEqual([stored.timezone, stored.source], ['Asia/Tokyo', 'manual']);
  assert.strictEqual(tz.resolveLeadTimezone({ email: 'a@b.com' }), null);
});

t('rows written on import carry location fields only when known', () => {
  const row = tz.withLeadLocationFields({ email: 'a@b.com' }, { email: 'a@b.com', country: 'United Kingdom', city: 'Leeds' });
  assert.strictEqual(row.country, 'GB');
  assert.strictEqual(row.city, 'Leeds');
  assert.strictEqual(row.timezone, 'Europe/London');
  const bare = tz.withLeadLocationFields({ email: 'x@y.com' }, { email: 'x@y.com' });
  assert.ok(!('timezone' in bare) && !('country' in bare), JSON.stringify(bare));
});

t('import headers map to location fields', () => {
  const map = autoMapImportHeaders(['Email', 'First Name', 'Country', 'State', 'City', 'Time Zone']);
  assert.strictEqual(map['Country'], 'country');
  assert.strictEqual(map['State'], 'state');
  assert.strictEqual(map['City'], 'city');
  assert.strictEqual(map['Time Zone'], 'timezone');
});

t('re-import keeps a timezone set by hand', () => {
  const merged = mergeImportedLead(
    { email: 'a@b.com', timezone: 'Asia/Tokyo', timezone_source: 'manual', country: 'JP' },
    { email: 'a@b.com', timezone: 'America/New_York', timezone_source: 'country', country: 'US' }
  );
  assert.strictEqual(merged.timezone, 'Asia/Tokyo');
  assert.strictEqual(merged.country, 'US');
  const explicit = mergeImportedLead(
    { email: 'a@b.com', timezone: 'Asia/Tokyo', timezone_source: 'manual' },
    { email: 'a@b.com', timezone: 'Europe/Paris', timezone_source: 'explicit' }
  );
  assert.strictEqual(explicit.timezone, 'Europe/Paris');
  const blank = mergeImportedLead({ email: 'a@b.com', city: 'Leeds' }, { email: 'a@b.com', city: '' });
  assert.strictEqual(blank.city, 'Leeds');
});

const campaign = (on) => ({ timezone: 'Asia/Kolkata', send_days: ['mon', 'tue', 'wed', 'thu', 'fri'], send_window_start: '09:00', send_window_end: '17:00', send_in_lead_timezone: on });

t('per-lead schedule only when the campaign opts in', () => {
  const ny = { country: 'US' };
  assert.strictEqual(tz.scheduleForLead(campaign(false), ny).timezone, 'Asia/Kolkata');
  const on = tz.scheduleForLead(campaign(true), ny);
  assert.deepStrictEqual([on.timezone, on.usesLeadTimezone], ['America/New_York', true]);
  const unknown = tz.scheduleForLead(campaign(true), {});
  assert.deepStrictEqual([unknown.timezone, unknown.usesLeadTimezone], ['Asia/Kolkata', false]);
});

t('step 1 start time is in the lead\'s own window', () => {
  // Wednesday 15:00 UTC: 10:00 New York, 02:00 Thursday Sydney
  const now = new Date('2026-12-16T15:00:00.000Z');
  const step1 = { step_order: 1, schedule_mode: 'relative', delay_days: 0 };
  const syd = stepOneNextSendAtForLead(step1, campaign(true), { timezone: 'Australia/Sydney' }, now);
  assert.strictEqual(syd, '2026-12-16T22:00:00.000Z', 'Thursday 09:00 Sydney');
  const ny = stepOneNextSendAtForLead(step1, campaign(true), { country: 'US' }, now);
  assert.ok(ny === null || Date.parse(ny) <= now.getTime() + 60_000, 'New York is open now: ' + ny);
  const off = stepOneNextSendAtForLead(step1, campaign(false), { timezone: 'Australia/Sydney' }, now);
  const offWas = require(path.join(root, 'lib/email/schedule-engine.ts')).computeStepOneInitialNextSendAt(step1, tz.scheduleForLead(campaign(false), null), now);
  assert.strictEqual(off, offWas, 'option off is unchanged');
});

console.log(`${ok}/11 lead timezone checks passed`);
