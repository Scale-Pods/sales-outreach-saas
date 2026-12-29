import assert from "node:assert/strict";
import { buildEditTemplatePayload, formatMetaEditError } from "../lib/whatsapp/template-builder";

let passed = 0;
function test(name: string, fn: () => void) {
    fn();
    passed++;
}

test("buildEditTemplatePayload omits category for approved templates and includes it for rejected ones", () => {
    const baseDraft = {
        name: "sales_intro_v1",
        category: "MARKETING" as const,
        language: "en",
        headerFormat: "NONE" as const,
        body: "Hi {{1}}, quick question about your team at {{2}}. Reply STOP to opt out.",
        samples: ["Priya", "Northline"],
        footer: "ScalePods",
        buttons: [{ type: "QUICK_REPLY" as const, text: "Tell me more" }],
    };

    const approvedPayload = buildEditTemplatePayload({ draft: baseDraft, allowCategoryChange: false });
    assert.equal("category" in approvedPayload, false);
    assert.equal("name" in approvedPayload, false);
    assert.equal("language" in approvedPayload, false);
    assert.ok(Array.isArray(approvedPayload.components));
    assert.equal(approvedPayload.components.length, 3);

    const rejectedPayload = buildEditTemplatePayload({ draft: baseDraft, allowCategoryChange: true });
    assert.equal(rejectedPayload.category, "MARKETING");
    assert.equal("name" in rejectedPayload, false);
    assert.equal("language" in rejectedPayload, false);
});

test("formatMetaEditError translates edit quota, category, and pending errors into plain English", () => {
    const quota = formatMetaEditError(429, "Template edit limit exceeded");
    assert.match(quota, /once per 24 hours/i);
    assert.match(quota, /10 times per 30 days/i);

    const category = formatMetaEditError(400, "Cannot change category on approved template");
    assert.match(category, /cannot|does not allow/i);

    const pending = formatMetaEditError(400, "Template is pending review");
    assert.match(pending, /already in review/i);

    const other = formatMetaEditError(400, "Bad parameter");
    assert.match(other, /Bad parameter/);
});

console.log(`${passed} passed, 0 failed`);
