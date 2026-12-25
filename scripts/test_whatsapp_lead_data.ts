import assert from "node:assert/strict";
import {
    checkMissingVariableCoverage,
    encodeParamWithEmpty,
    parseParamWithEmpty,
    resolveParamValue,
} from "../lib/whatsapp/variables";
import { nextPhoneToTry, orderedLeadPhones, shouldTryNextPhone } from "../lib/whatsapp/multi-phone";
import { detectPasteFirstColumn, detectPhoneSlot, normalizeMessyPhone, splitFullName } from "../lib/email/lead-importer";

let passed = 0;
function test(name: string, fn: () => void) {
    fn();
    passed++;
}

// Item 7: No silent "there" fallback
test("resolveParamValue never substitutes a hidden 'there' word", () => {
    const emptyLead = { first_name: "", last_name: "" };

    const unset = resolveParamValue("{{last_name}}", emptyLead);
    assert.equal(unset.ok, false);
    if (!unset.ok) assert.match(unset.reason, /last name/i);

    const skipped = resolveParamValue(encodeParamWithEmpty("{{last_name}}", { mode: "skip" }), emptyLead);
    assert.equal(skipped.ok, false);
    if (!skipped.ok) assert.match(skipped.reason, /Skipped: no last name/i);

    const withDefault = resolveParamValue(encodeParamWithEmpty("{{last_name}}", { mode: "default", value: "team" }), emptyLead);
    assert.deepEqual(withDefault, { ok: true, value: "team", usedDefault: true });

    const present = resolveParamValue("{{first_name}}", { first_name: "Naveen", last_name: "" });
    assert.deepEqual(present, { ok: true, value: "Naveen" });
});

test("a lead with only one name is greeted by it, never twice in one message", () => {
    const lead = { first_name: "Naveen", last_name: "" };
    assert.deepEqual(resolveParamValue("{{last_name}}", lead), { ok: true, value: "Naveen", otherName: true });
    assert.deepEqual(resolveParamValue("{{first_name}}|skip", { first_name: null, last_name: "Rao" }), { ok: true, value: "Rao", otherName: true });
    const both = ["{{first_name}}", "{{last_name}}|default:ji"];
    assert.deepEqual(resolveParamValue(both[1], lead, both), { ok: true, value: "ji", usedDefault: true });
    // both names asked for, one known: "Hi there Naveen", also where the step says to skip
    const step = ["{{first_name}}|skip", "{{last_name}}|skip", "{{company}}"];
    const read = (l: object, s = step) => s.slice(0, 2).map((p) => resolveParamValue(p, l, s)).map((r) => (r.ok ? r.value : r.reason));
    assert.deepEqual(read(lead), ["there", "Naveen"]);
    assert.deepEqual(read({ last_name: "Rao" }), ["there", "Rao"]);
    assert.deepEqual(read({ first_name: "Asha", last_name: "Rao" }), ["Asha", "Rao"]);
    assert.deepEqual(read(lead, both), ["Naveen", "ji"]);
    assert.equal(resolveParamValue(step[1], {}, step).ok, false);
    const cover = checkMissingVariableCoverage([{ step_order: 1, whatsapp_params: step.slice(0, 2) }], [lead]);
    assert.deepEqual(cover, { warnings: [], blocking: [] });
    assert.deepEqual(resolveParamValue("{{first_name}}", { custom_variables: { customer_name: "Asha Rao" } }), { ok: true, value: "Asha" });
    assert.deepEqual(resolveParamValue("{{full_name}}", { custom_fields: { employeeName: "Asha Rao" } }), { ok: true, value: "Asha Rao" });
});

test("parseParamWithEmpty round-trips default and skip cleanly", () => {
    const d = encodeParamWithEmpty("{{company}}", { mode: "default", value: "your company" });
    assert.deepEqual(parseParamWithEmpty(d), {
        source: { kind: "text", template: "{{company}}" },
        onEmpty: { mode: "default", value: "your company" },
    });

    const s = encodeParamWithEmpty("{{last_name}}", { mode: "skip" });
    assert.deepEqual(parseParamWithEmpty(s), {
        source: { kind: "text", template: "{{last_name}}" },
        onEmpty: { mode: "skip" },
    });
});

test("checkMissingVariableCoverage blocks when empty for all leads with no default and warns when partial", () => {
    const leads = [
        { first_name: "Naveen", last_name: "" },
        { first_name: "Priya", last_name: "" },
        { first_name: "", last_name: "" },
    ];
    const res = checkMissingVariableCoverage(
        [{ step_order: 1, whatsapp_params: ["{{first_name}}", "{{company}}"] }],
        leads,
    );
    assert.equal(res.blocking.length, 1);
    assert.match(res.blocking[0], /3 of 3 leads have no company/);
    assert.equal(res.warnings.length, 1);
    assert.match(res.warnings[0], /1 of 3 leads have no first name/);

    // With explicit default, no longer blocking
    const resWithDefault = checkMissingVariableCoverage(
        [{ step_order: 1, whatsapp_params: [encodeParamWithEmpty("{{company}}", { mode: "default", value: "your company" })] }],
        leads,
    );
    assert.equal(resWithDefault.blocking.length, 0);
    assert.equal(resWithDefault.warnings.length, 0);
});

// Item 10: Sequential multi-phone fallback
test("orderedLeadPhones keeps primary first, respects priority order, and caps at maxPhones", () => {
    const lead = {
        phone_e164: "+919876543210",
        phone_numbers: [
            { number: "+919876543212", priority: 3 },
            { number: "+919876543211", priority: 2 },
            { number: "+919876543213", priority: 4 },
        ],
    };
    assert.deepEqual(orderedLeadPhones(lead, 3), ["+919876543210", "+919876543211", "+919876543212"]);
    assert.deepEqual(orderedLeadPhones(lead, 5), ["+919876543210", "+919876543211", "+919876543212", "+919876543213"]);
});

test("shouldTryNextPhone allows fallback ONLY on not_on_whatsapp and invalid", () => {
    assert.equal(shouldTryNextPhone("not_on_whatsapp"), true);
    assert.equal(shouldTryNextPhone("invalid"), true);
    assert.equal(shouldTryNextPhone("rate_limit"), false);
    assert.equal(shouldTryNextPhone("template"), false);
    assert.equal(shouldTryNextPhone("billing"), false);
    assert.equal(shouldTryNextPhone("marketing_opt_out"), false);
    assert.equal(shouldTryNextPhone("temporary"), false);
});

test("nextPhoneToTry moves 1 -> 2 -> 3 -> null sequentially", () => {
    const lead = {
        phone_e164: "+919876543210",
        phone_numbers: [
            { number: "+919876543211", priority: 2 },
            { number: "+919876543212", priority: 3 },
        ],
    };
    assert.equal(nextPhoneToTry(lead, []), "+919876543210");
    assert.equal(nextPhoneToTry(lead, ["+919876543210"]), "+919876543211");
    assert.equal(nextPhoneToTry(lead, ["+919876543210", "+919876543211"]), "+919876543212");
    assert.equal(nextPhoneToTry(lead, ["+919876543210", "+919876543211", "+919876543212"]), null);
});

// Item 9: Full name split, phone-first paste, phone slot detection, and 8+ messy phone formats
test("splitFullName splits first word and rest cleanly", () => {
    assert.deepEqual(splitFullName("Naveen R"), { first_name: "Naveen", last_name: "R" });
    assert.deepEqual(splitFullName("Priya Sharma Rao"), { first_name: "Priya", last_name: "Sharma Rao" });
    assert.deepEqual(splitFullName("Arjun"), { first_name: "Arjun", last_name: "" });
    assert.deepEqual(splitFullName("   "), { first_name: "", last_name: "" });
});

test("detectPasteFirstColumn detects phone-first vs email-first paste", () => {
    assert.equal(detectPasteFirstColumn("+91 98765 43210, Naveen, ScalePods\n+91 82748 20935, Abeer"), "phone");
    assert.equal(detectPasteFirstColumn("naveen@scalepods.co, Naveen\npriya@northline.io, Priya"), "email");
});

test("detectPhoneSlot maps primary, secondary, and tertiary phone headers", () => {
    assert.equal(detectPhoneSlot("Phone"), 1);
    assert.equal(detectPhoneSlot("WhatsApp Number"), 1);
    assert.equal(detectPhoneSlot("Mobile 2"), 2);
    assert.equal(detectPhoneSlot("secondary_phone"), 2);
    assert.equal(detectPhoneSlot("Phone 3"), 3);
    assert.equal(detectPhoneSlot("Company"), null);
});

test("normalizeMessyPhone handles 8+ real-world formats", () => {
    const cases: Array<[string, string, string]> = [
        ["+91 98765 43210", "+91", "+919876543210"],
        ["+91-98765-43210", "+91", "+919876543210"],
        ["+91 (987) 654-3210", "+91", "+919876543210"],
        ["0091.98765.43210", "+91", "+919876543210"],
        ["098765 43210", "+91", "+919876543210"],
        ["9876543210", "+91", "+919876543210"],
        ["(415) 555-0199", "+1", "+14155550199"],
        ["+1 415-555-0199 ext. 12", "+1", "+14155550199"],
        ["whatsapp: +971 50 123 4567", "+971", "+971501234567"],
    ];
    for (const [input, cc, expected] of cases) {
        const res = normalizeMessyPhone(input, cc);
        assert.equal(res.ok, true, `Expected ${input} to parse`);
        if (res.ok) assert.equal(res.e164, expected, `For ${input}`);
    }
    assert.equal(normalizeMessyPhone("9876543210", "").ok, false);
    assert.equal(normalizeMessyPhone("abc", "+91").ok, false);
});

console.log(`${passed} passed, 0 failed`);
