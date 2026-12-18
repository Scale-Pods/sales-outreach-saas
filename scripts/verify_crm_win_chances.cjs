// Editable win chance per CRM stage (lib/email/crm-pipeline.ts, lib/email/crm-win-chances.ts, migration 070).
require('tsx/cjs');
const assert = require('assert');
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
const P = require('../lib/email/crm-pipeline.ts');
const { loadWinChances, saveWinChances } = require('../lib/email/crm-win-chances.ts');

let pass = 0;
const ok = (n) => { pass++; console.log('ok', n); };

(async () => {
  // Defaults are unchanged.
  const d = P.resolveWinChances(null);
  assert.deepStrictEqual(d, P.STAGE_WIN_PROBABILITY);
  assert.deepStrictEqual(P.winChancePercents(d), { lead: 10, interested: 25, meeting_booked: 50, meeting_completed: 65, proposal_sent: 80 });
  ok('no settings means the default chances');

  // Custom values apply only to valid open stages; won/lost stay fixed.
  const c = P.resolveWinChances({ lead: 5, proposal_sent: 90, won: 50, lost: 20, interested: 150, meeting_booked: 12.5 });
  assert.strictEqual(c.lead, 0.05);
  assert.strictEqual(c.proposal_sent, 0.9);
  assert.strictEqual(c.won, 1);
  assert.strictEqual(c.lost, 0);
  assert.strictEqual(c.interested, 0.25, 'out of range falls back to default');
  assert.strictEqual(c.meeting_booked, 0.5, 'fractions fall back to default');
  ok('custom chances apply to open stages only, bad values fall back');

  // The forecast uses the workspace's chances.
  const deals = [
    { stage: 'lead', value_cents: 100000 },
    { stage: 'proposal_sent', value_cents: 200000 },
    { stage: 'won', value_cents: 50000 },
  ];
  assert.strictEqual(P.summarizePipeline(deals).weighted_forecast_cents, 10000 + 160000);
  assert.strictEqual(P.summarizePipeline(deals, P.resolveWinChances({ lead: 50, proposal_sent: 100 })).weighted_forecast_cents, 50000 + 200000);
  ok('weighted forecast uses the workspace chances');

  assert.match(P.weightedForecastExplanation(P.resolveWinChances({ lead: 33 })), /Lead 33%, Interested 25%/);
  assert.match(P.weightedForecastExplanation(), /Lead 10%/);
  ok('the forecast explanation shows the chances in use');

  // Validation.
  const good = { lead: 0, interested: '20', meeting_booked: 40, meeting_completed: 70, proposal_sent: 100 };
  const v = P.validateWinChancePercents(good);
  assert.ok(v.ok);
  assert.deepStrictEqual(v.value, { lead: 0, interested: 20, meeting_booked: 40, meeting_completed: 70, proposal_sent: 100 });
  for (const [bad, re] of [
    [null, /each stage/],
    [[], /each stage/],
    [{ ...good, won: 100 }, /won isn't a stage/],
    [{ ...good, lead: 101 }, /Lead needs a whole number/],
    [{ ...good, lead: -1 }, /Lead needs a whole number/],
    [{ ...good, lead: 10.5 }, /Lead needs a whole number/],
    [{ ...good, interested: '' }, /Interested needs a whole number/],
    [{ ...good, proposal_sent: null }, /Proposal Sent needs a whole number/],
    [{ lead: 10 }, /Interested needs a whole number/],
  ]) {
    const r = P.validateWinChancePercents(bad);
    assert.ok(!r.ok, JSON.stringify(bad));
    assert.match(r.error, re);
  }
  ok('the form refuses unknown stages, missing stages and values outside 0 to 100');

  // Saving and loading.
  const db = createFakeSupabase({ workspaces: [{ id: 'w1', crm_win_chances: null }, { id: 'w2', crm_win_chances: null }] });
  let cur = await loadWinChances(db, 'w1');
  assert.deepStrictEqual(cur, { chances: P.STAGE_WIN_PROBABILITY, custom: false, available: true });
  assert.ok((await saveWinChances(db, 'w1', v.value)).ok);
  cur = await loadWinChances(db, 'w1');
  assert.strictEqual(cur.custom, true);
  assert.strictEqual(cur.chances.lead, 0);
  assert.strictEqual(cur.chances.proposal_sent, 1);
  assert.strictEqual(db.tables.workspaces[1].crm_win_chances, null, 'other workspace untouched');
  ok('saved chances load back for that workspace only');

  // Saving the defaults (or reset) stores null.
  assert.ok((await saveWinChances(db, 'w1', P.winChancePercents(P.STAGE_WIN_PROBABILITY))).ok);
  assert.strictEqual(db.tables.workspaces[0].crm_win_chances, null);
  await saveWinChances(db, 'w1', v.value);
  await saveWinChances(db, 'w1', null);
  assert.strictEqual(db.tables.workspaces[0].crm_win_chances, null);
  assert.strictEqual((await loadWinChances(db, 'w1')).custom, false);
  ok('defaults and reset are stored as empty');

  // Before migration 070: reads fall back, saves report it.
  const missing = {
    from() {
      const q = { select() { return q; }, update() { return q; }, eq() { return q; }, maybeSingle() { return q; },
        then(res) { return res({ data: null, error: { code: '42703', message: 'column workspaces.crm_win_chances does not exist' } }); } };
      return q;
    },
  };
  const m = await loadWinChances(missing, 'w1');
  assert.deepStrictEqual(m, { chances: P.STAGE_WIN_PROBABILITY, custom: false, available: false });
  const ms = await saveWinChances(missing, 'w1', v.value);
  assert.strictEqual(ms.ok, false);
  assert.strictEqual(ms.missingColumn, true);
  ok('before the database update the defaults are used and saving says why it cannot');

  console.log(`\n${pass}/8 CRM win chance checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
