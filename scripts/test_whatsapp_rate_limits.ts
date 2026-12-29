import assert from "node:assert/strict";
import { checkRateLimit } from "../lib/email/rate-limit";
import { WA_RATE_LIMITS, formatWhatsAppRateLimitResponse } from "../lib/whatsapp/rate-limit";

async function main() {
    let passed = 0;
    let failed = 0;

    async function test(name: string, fn: () => void | Promise<void>) {
        try {
            await fn();
            passed++;
        } catch (e) {
            failed++;
            console.error(`FAIL: ${name}\n`, e);
        }
    }

    await test("all WhatsApp rate-limit policies are positive and bounded", () => {
        const entries = Object.entries(WA_RATE_LIMITS);
        assert.ok(entries.length >= 8);
        for (const [key, policy] of entries) {
            assert.ok(policy.namespace.startsWith("wa:"), `${key} namespace must start with wa:`);
            assert.ok(policy.limit >= 1 && policy.limit <= 100, `${key} limit out of bounds: ${policy.limit}`);
            assert.ok(policy.windowMs >= 1000, `${key} windowMs too small`);
        }
    });

    await test("sliding window allows up to limit then blocks with Retry-After", () => {
        const ns = `wa:test:${Date.now()}`;
        const ws = "ws:alpha-001";
        for (let i = 0; i < 3; i++) {
            const res = checkRateLimit({ namespace: ns, limit: 3, windowMs: 60_000, userId: ws });
            assert.equal(res.allowed, true);
            assert.equal(res.remaining, 2 - i);
        }
        const blocked = checkRateLimit({ namespace: ns, limit: 3, windowMs: 60_000, userId: ws });
        assert.equal(blocked.allowed, false);
        assert.equal(blocked.remaining, 0);
        assert.ok(blocked.retryAfterSeconds >= 1);
    });

    await test("rate limit buckets are isolated per workspace", () => {
        const ns = `wa:iso:${Date.now()}`;
        const a1 = checkRateLimit({ namespace: ns, limit: 1, windowMs: 60_000, userId: "ws:A" });
        const a2 = checkRateLimit({ namespace: ns, limit: 1, windowMs: 60_000, userId: "ws:A" });
        const b1 = checkRateLimit({ namespace: ns, limit: 1, windowMs: 60_000, userId: "ws:B" });
        assert.equal(a1.allowed, true);
        assert.equal(a2.allowed, false);
        assert.equal(b1.allowed, true);
    });

    await test("formatWhatsAppRateLimitResponse emits HTTP 429 and standard headers", async () => {
        const resp = formatWhatsAppRateLimitResponse({
            allowed: false,
            limit: 10,
            remaining: 0,
            retryAfterSeconds: 12,
        });
        assert.equal(resp.status, 429);
        assert.equal(resp.headers.get("Retry-After"), "12");
        assert.equal(resp.headers.get("X-RateLimit-Limit"), "10");
        assert.equal(resp.headers.get("X-RateLimit-Remaining"), "0");
        const body = await resp.json();
        assert.equal(body.code, "RATE_LIMITED");
        assert.equal(body.retry_after_seconds, 12);
        assert.match(body.error, /12s/);
    });

    await test("formatWhatsAppRateLimitResponse clamps zero retryAfterSeconds to 1", () => {
        const resp = formatWhatsAppRateLimitResponse({
            allowed: false,
            limit: 5,
            remaining: 0,
            retryAfterSeconds: 0,
        });
        assert.equal(resp.status, 429);
        assert.equal(resp.headers.get("Retry-After"), "1");
    });

    console.log(`${passed} passed, ${failed} failed`);
    if (failed > 0) process.exit(1);
}

main();
