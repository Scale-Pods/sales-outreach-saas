import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { enforceRateLimit } from "../lib/email/rate-limit";

const ROUTES = [
    "app/api/outreach/route.ts",
    "app/api/outreach/[id]/route.ts",
    "app/api/outreach/[id]/leads/route.ts",
    "app/api/outreach/[id]/leads/[leadId]/route.ts",
    "app/api/outreach/enrol/route.ts",
    "app/api/outreach/leads/[leadId]/route.ts",
    "app/api/outreach/preview/route.ts",
    "app/api/support/tickets/route.ts",
];

let passed = 0;

function test(name: string, fn: () => void) {
    fn();
    passed++;
    console.log("ok", name);
}

test("every target route runs enforcePersistentRateLimit after auth", () => {
    for (const rel of ROUTES) {
        const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
        const authIdx = src.indexOf("requireRealWorkspace()");
        const limitIdx = src.indexOf("enforcePersistentRateLimit(");
        assert.ok(authIdx !== -1, `${rel} missing requireRealWorkspace()`);
        assert.ok(limitIdx !== -1, `${rel} missing enforcePersistentRateLimit()`);
        assert.ok(limitIdx > authIdx, `${rel} checks rate limit before auth`);
        assert.match(src, /userId:\s*s\.userId/, `${rel} must key by s.userId`);
    }
});

test("normal calls pass and over-limit returns 429 with Retry-After", () => {
    const ns = `test_outreach_limit_${Date.now()}`;
    for (let i = 0; i < 3; i++) {
        const res = enforceRateLimit({ namespace: ns, limit: 3, windowMs: 60_000, userId: "user-1" });
        assert.equal(res, null);
    }
    const blocked = enforceRateLimit({ namespace: ns, limit: 3, windowMs: 60_000, userId: "user-1" });
    assert.ok(blocked, "expected 429 response");
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("Retry-After")) >= 1);

    // Separate user is unaffected
    const otherUser = enforceRateLimit({ namespace: ns, limit: 3, windowMs: 60_000, userId: "user-2" });
    assert.equal(otherUser, null);
});

console.log(`${passed} passed, 0 failed`);
