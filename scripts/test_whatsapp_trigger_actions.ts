import assert from "node:assert/strict";
import {
    buildTemplateBodyParams,
    computeDailyLimitRemaining,
    decideScheduledFollowupPlan,
    willWindowBeOpenAt,
} from "../lib/whatsapp/trigger-actions";

let passed = 0;
function test(name: string, fn: () => void) {
    fn();
    passed++;
}

test("computeDailyLimitRemaining respects messaging tiers and clamps at zero", () => {
    assert.equal(computeDailyLimitRemaining("TIER_250", 0), 250);
    assert.equal(computeDailyLimitRemaining("TIER_250", 249), 1);
    assert.equal(computeDailyLimitRemaining("TIER_250", 300), 0);
    assert.equal(computeDailyLimitRemaining("TIER_2K", 1500), 500);
    assert.equal(computeDailyLimitRemaining("TIER_UNLIMITED", 1000), 99_000);
    assert.equal(computeDailyLimitRemaining(null, 50), 200);
});

test("willWindowBeOpenAt enforces Meta 24-hour window", () => {
    const base = Date.UTC(2026, 11, 28, 10, 0, 0);
    const inbound = new Date(base).toISOString();
    assert.equal(willWindowBeOpenAt(inbound, base + 23 * 3600_000), true);
    assert.equal(willWindowBeOpenAt(inbound, base + 24 * 3600_000), false);
    assert.equal(willWindowBeOpenAt(inbound, base + 36 * 3600_000), false);
    assert.equal(willWindowBeOpenAt(null, base + 60_000), false);
    assert.equal(willWindowBeOpenAt("not-a-date", base + 60_000), false);
});

test("decideScheduledFollowupPlan requires template when follow-up lands outside 24h window", () => {
    const now = Date.UTC(2026, 11, 28, 12, 0, 0);
    const inbound = new Date(now - 2 * 3600_000).toISOString(); // 2h ago

    // 25h delay -> 27h after inbound -> closed -> blocked without template
    const closedNoTpl = decideScheduledFollowupPlan({
        delayMinutes: 25 * 60,
        lastInboundAt: inbound,
        nowMs: now,
        template: null,
    });
    assert.equal(closedNoTpl.ok, false);
    if (!closedNoTpl.ok) assert.equal(closedNoTpl.reason, "followup_requires_template");

    // 25h delay WITH template -> allowed
    const closedWithTpl = decideScheduledFollowupPlan({
        delayMinutes: 25 * 60,
        lastInboundAt: inbound,
        nowMs: now,
        template: { name: "sales_follow_up_v1", language: "en", bodyParams: ["Priya", "ScalePods"] },
    });
    assert.equal(closedWithTpl.ok, true);
    if (closedWithTpl.ok) {
        assert.equal(closedWithTpl.useTemplate, true);
        assert.equal(closedWithTpl.windowOpenAtSend, false);
    }

    // 1h delay -> 3h after inbound -> open -> free-text allowed
    const openNoTpl = decideScheduledFollowupPlan({
        delayMinutes: 60,
        lastInboundAt: inbound,
        nowMs: now,
        template: null,
    });
    assert.equal(openNoTpl.ok, true);
    if (openNoTpl.ok) {
        assert.equal(openNoTpl.useTemplate, false);
        assert.equal(openNoTpl.windowOpenAtSend, true);
    }
});

test("buildTemplateBodyParams fills lead variables and formats preview", () => {
    const res = buildTemplateBodyParams(
        ["{{first_name}}", "{{company}}"],
        "Hi {{1}}, following up from {{2}}.",
        { first_name: "Priya", company: "Northline Labs" },
    );
    assert.deepEqual(res.bodyParams, ["Priya", "Northline Labs"]);
    assert.equal(res.bodyPreview, "Hi Priya, following up from Northline Labs.");

    const fallback = buildTemplateBodyParams(
        ["{{first_name}}", "{{company}}"],
        "Hi {{1}}, following up from {{2}}.",
        {},
    );
    assert.deepEqual(fallback.bodyParams, ["-", "-"]);
    assert.equal(fallback.bodyPreview, "Hi -, following up from -.");

    // Extra placeholders in template body beyond rawParams length still get safe "-" defaults
    const sparse = buildTemplateBodyParams(
        ["{{first_name}}"],
        "Hi {{1}}, from {{2}} on {{3}}.",
        { first_name: "Arjun" },
    );
    assert.deepEqual(sparse.bodyParams, ["Arjun", "-", "-"]);
    assert.equal(sparse.bodyPreview, "Hi Arjun, from - on -.");
});

test("decideScheduledFollowupPlan handles zero delay and exact 24h boundary safely", () => {
    const now = Date.UTC(2026, 11, 28, 12, 0, 0);
    const inbound = new Date(now - 23 * 3600_000 - 59 * 60_000).toISOString(); // 23h59m ago

    // delay 0 is clamped to 1m -> lands at exactly 24h -> closed without template
    const boundary = decideScheduledFollowupPlan({
        delayMinutes: 0,
        lastInboundAt: inbound,
        nowMs: now,
        template: null,
    });
    assert.equal(boundary.ok, false);
    if (!boundary.ok) assert.equal(boundary.reason, "followup_requires_template");
});

console.log(`${passed} passed, 0 failed`);
