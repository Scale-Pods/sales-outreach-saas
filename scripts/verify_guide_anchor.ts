import assert from 'assert';
import { computeCoachAnchor } from '../lib/email/guide/anchor';
const vp = { width: 1440, height: 900 };
const panel = { width: 340, height: 300 };
let n = 0;
const overlaps = (a: any, t: any) => !(a.left + panel.width <= t.left || a.left >= t.left + t.width || a.top + panel.height <= t.top || a.top >= t.top + t.height);
// narrow left target -> to the right
const t1 = { left: 260, top: 200, width: 300, height: 40 };
const a1 = computeCoachAnchor(t1, panel, vp)!; assert.strictEqual(a1.side, 'right'); assert.ok(!overlaps(a1, t1)); n++;
// target near right edge -> to the left
const t2 = { left: 1200, top: 300, width: 200, height: 40 };
const a2 = computeCoachAnchor(t2, panel, vp)!; assert.strictEqual(a2.side, 'left'); assert.ok(!overlaps(a2, t2)); n++;
// wide toolbar -> below, never over it
const t3 = { left: 100, top: 120, width: 1250, height: 60 };
const a3 = computeCoachAnchor(t3, panel, vp)!; assert.strictEqual(a3.side, 'below'); assert.ok(!overlaps(a3, t3)); n++;
// whole-page section (like the CRM board) -> corner dock (null)
assert.strictEqual(computeCoachAnchor({ left: 240, top: 80, width: 1180, height: 800 }, panel, vp), null); n++;
// offscreen / phone / zero size -> null
assert.strictEqual(computeCoachAnchor({ left: 10, top: 2000, width: 100, height: 20 }, panel, vp), null); n++;
assert.strictEqual(computeCoachAnchor(t1, panel, { width: 600, height: 800 }), null); n++;
assert.strictEqual(computeCoachAnchor({ left: 0, top: 0, width: 0, height: 0 }, panel, vp), null); n++;
// stays inside the viewport and below the top bar
for (const a of [a1, a2, a3]) { assert.ok(a.left >= 12 && a.left + panel.width <= vp.width - 12); assert.ok(a.top >= 64 && a.top + panel.height <= vp.height - 12); }
n++;
console.log(`${n}/8 guide anchor checks passed`);
