import assert from "node:assert/strict";
import { evaluateSpendThreshold, rowSpendUsd, type SpendAlertThreshold } from "../lib/email/ai-budget";

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
    try {
        fn();
        passed++;
    } catch (e) {
        failed++;
        console.error(`FAIL: ${name}\n`, e);
    }
}

test("evaluateSpendThreshold ignores invalid caps and spend below 80%", () => {
    const seen = new Set<SpendAlertThreshold>();
    assert.equal(evaluateSpendThreshold(5, 0, seen), null);
    assert.equal(evaluateSpendThreshold(5, -10, seen), null);
    assert.equal(evaluateSpendThreshold(0, 100, seen), null);
    assert.equal(evaluateSpendThreshold(79.9, 100, seen), null);
});

test("evaluateSpendThreshold fires once at 80% and once at 100%", () => {
    const seen = new Set<SpendAlertThreshold>();
    assert.equal(evaluateSpendThreshold(80, 100, seen), 80);
    seen.add(80);
    assert.equal(evaluateSpendThreshold(85, 100, seen), null);
    assert.equal(evaluateSpendThreshold(99.9, 100, seen), null);
    assert.equal(evaluateSpendThreshold(100, 100, seen), 100);
    seen.add(100);
    assert.equal(evaluateSpendThreshold(130, 100, seen), null);
});

test("evaluateSpendThreshold jumps straight to 100 on sudden spike", () => {
    const seen = new Set<SpendAlertThreshold>();
    assert.equal(evaluateSpendThreshold(105, 100, seen), 100);
    seen.add(80);
    seen.add(100);
    assert.equal(evaluateSpendThreshold(105, 100, seen), null);
});

test("rowSpendUsd prefers explicit cost_usd and estimates unpriced token rows", () => {
    assert.equal(rowSpendUsd({ cost_usd: 0.123 }), 0.123);
    assert.equal(rowSpendUsd({ cost_usd: null, input_tokens: 1_000_000, output_tokens: 1_000_000 }), 5);
    assert.equal(rowSpendUsd({ cost_usd: null, input_tokens: 0, output_tokens: 0 }), 0.01);
});

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
