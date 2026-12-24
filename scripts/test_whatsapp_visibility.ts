import assert from "node:assert/strict";
import { buildPreviewFromTemplate, parseTemplateComponents } from "../lib/whatsapp/template-components";

let passed = 0;
function test(name: string, fn: () => void) {
    fn();
    passed++;
}

test("parseTemplateComponents extracts header, body, footer, buttons, and samples", () => {
    const parsed = parseTemplateComponents([
        { type: "HEADER", format: "TEXT", text: "Hello {{1}}" },
        {
            type: "BODY",
            text: "Hi {{1}}, welcome to {{2}}!",
            example: { body_text: [["Priya", "ScalePods"]] },
        },
        { type: "FOOTER", text: "reply stop to unsubscribe" },
        {
            type: "BUTTONS",
            buttons: [
                { type: "QUICK_REPLY", text: "Book quick call" },
                { type: "URL", text: "Visit website", url: "https://sales.scalepods.tech" },
                { type: "PHONE_NUMBER", text: "Call us", phone_number: "+919876543210" },
                { type: "QUICK_REPLY", text: "Not now" },
            ],
        },
    ]);

    assert.equal(parsed.headerFormat, "TEXT");
    assert.equal(parsed.headerText, "Hello {{1}}");
    assert.equal(parsed.body, "Hi {{1}}, welcome to {{2}}!");
    assert.equal(parsed.footer, "reply stop to unsubscribe");
    assert.equal(parsed.buttons.length, 4);
    assert.deepEqual(parsed.buttons[0], { type: "QUICK_REPLY", text: "Book quick call" });
    assert.deepEqual(parsed.buttons[1], { type: "URL", text: "Visit website", url: "https://sales.scalepods.tech" });
    assert.deepEqual(parsed.buttons[2], { type: "PHONE_NUMBER", text: "Call us", phone_number: "+919876543210" });
    assert.deepEqual(parsed.samples, ["Priya", "ScalePods"]);
});

test("parseTemplateComponents falls back cleanly when components are missing", () => {
    const parsed = parseTemplateComponents(null, { body_text: "Hi {{1}}", header_format: "IMAGE" });
    assert.equal(parsed.headerFormat, "IMAGE");
    assert.equal(parsed.headerText, "");
    assert.equal(parsed.body, "Hi {{1}}");
    assert.equal(parsed.footer, "");
    assert.deepEqual(parsed.buttons, []);
    assert.deepEqual(parsed.samples, []);
});

test("buildPreviewFromTemplate replaces placeholders in header and body", () => {
    const parsed = parseTemplateComponents([
        { type: "HEADER", format: "TEXT", text: "Offer for {{1}}" },
        { type: "BODY", text: "Hi {{1}}, we built a plan for {{2}}." },
        { type: "FOOTER", text: "Stop to opt out" },
        { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Yes" }] },
    ]);
    // values come in slot order: the body's, then the header's own variable
    const preview = buildPreviewFromTemplate(parsed, ["Ahmed", "Northline", "Northline"]);
    assert.equal(preview.headerText, "Offer for Northline");
    assert.equal(preview.body, "Hi Ahmed, we built a plan for Northline.");
    assert.equal(preview.footer, "Stop to opt out");
    assert.equal(preview.buttons.length, 1);
});

console.log(`${passed} passed, 0 failed`);
