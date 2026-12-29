import assert from "node:assert/strict";
import crypto from "node:crypto";
import { verifyMetaSignature } from "../lib/whatsapp/meta";
import {
    MAX_WHATSAPP_WEBHOOK_BYTES,
    canAdvanceMessageStatus,
    isWebhookPayloadTooLarge,
    lowerRankedStatuses,
    verifyTokenMatches,
} from "../lib/whatsapp/webhook-guard";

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

test("verifyTokenMatches accepts exact token and rejects mismatches/empty", () => {
    assert.equal(verifyTokenMatches("abc-123", "abc-123"), true);
    assert.equal(verifyTokenMatches("abc-124", "abc-123"), false);
    assert.equal(verifyTokenMatches("abc-12", "abc-123"), false);
    assert.equal(verifyTokenMatches("", ""), false);
    assert.equal(verifyTokenMatches(null, "abc-123"), false);
    assert.equal(verifyTokenMatches("abc-123", undefined), false);
});

test("verifyMetaSignature rejects bad/missing/tampered signatures", () => {
    const secret = "test-app-secret";
    const body = JSON.stringify({ entry: [] });
    const sig = `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
    assert.equal(verifyMetaSignature(body, sig, secret), true);
    assert.equal(verifyMetaSignature(body + " ", sig, secret), false);
    assert.equal(verifyMetaSignature(body, "sha256=deadbeef", secret), false);
    assert.equal(verifyMetaSignature(body, null, secret), false);
    assert.equal(verifyMetaSignature(body, sig, ""), false);
});

test("isWebhookPayloadTooLarge checks both header and actual byte length", () => {
    assert.equal(isWebhookPayloadTooLarge(null, 1024), false);
    assert.equal(isWebhookPayloadTooLarge(String(MAX_WHATSAPP_WEBHOOK_BYTES), undefined), false);
    assert.equal(isWebhookPayloadTooLarge(String(MAX_WHATSAPP_WEBHOOK_BYTES + 1), undefined), true);
    assert.equal(isWebhookPayloadTooLarge("100", MAX_WHATSAPP_WEBHOOK_BYTES + 1), true);
    assert.equal(isWebhookPayloadTooLarge("not-a-number", 500), false);
});

test("canAdvanceMessageStatus prevents out-of-order downgrades", () => {
    assert.equal(canAdvanceMessageStatus("queued", "sent"), true);
    assert.equal(canAdvanceMessageStatus("sent", "delivered"), true);
    assert.equal(canAdvanceMessageStatus("delivered", "read"), true);
    assert.equal(canAdvanceMessageStatus("read", "delivered"), false);
    assert.equal(canAdvanceMessageStatus("read", "sent"), false);
    assert.equal(canAdvanceMessageStatus("replied", "read"), false);
    assert.equal(canAdvanceMessageStatus("failed", "delivered"), false);
    assert.equal(canAdvanceMessageStatus("unsubscribed", "replied"), false);
    assert.equal(canAdvanceMessageStatus("sent", "failed"), true);
    assert.equal(canAdvanceMessageStatus("sent", "unknown_status"), false);
});

test("lowerRankedStatuses produces strict atomic DB guard lists", () => {
    assert.deepEqual(lowerRankedStatuses("delivered").sort(), ["queued", "sent"]);
    assert.deepEqual(lowerRankedStatuses("read").sort(), ["delivered", "queued", "sent"]);
    assert.deepEqual(lowerRankedStatuses("replied").sort(), ["delivered", "queued", "read", "sent"]);
    assert.ok(!lowerRankedStatuses("failed").includes("failed"));
    assert.ok(!lowerRankedStatuses("failed").includes("unsubscribed"));
    assert.deepEqual(lowerRankedStatuses("bogus"), []);
});

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
