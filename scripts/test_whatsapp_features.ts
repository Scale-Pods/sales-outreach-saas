// The rules behind opt-in, sending limits, A/B and follow-up conditions, counted buttons, chat files,
// follow-up lists and CRM updates. Pure functions, no network. Run: npx tsx scripts/test_whatsapp_features.ts
import assert from "node:assert/strict";
import { ratingOf, roomLeft, sharedLimit, sharingLimit } from "../lib/whatsapp/protection";
import { meetsCondition, versionB, versionFor } from "../lib/whatsapp/step-options";
import { buttonsOf, isTrackedUrl, sendComponents, templateSlots } from "../lib/whatsapp/meta-template";
import { mediaProblem } from "../lib/whatsapp/media-rules";
import { segmentLeads } from "../lib/whatsapp/segments";
import { computeVersionResults } from "../lib/whatsapp/funnel";
import { readVerdict } from "../lib/whatsapp/copy-check";
import { isRobot, clickBase } from "../lib/whatsapp/clicks";
import { isOptInSource } from "../lib/whatsapp/opt-in-sources";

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

const num = (id: string, extra: Record<string, unknown> = {}) => ({ id, waba_id: `waba-${id}`, business_id: "biz", messaging_limit_tier: "TIER_250", ...extra });

test("numbers of one business share one limit; another business's don't", () => {
    const all = [num("a"), num("b"), num("c", { business_id: "other" })];
    assert.deepEqual(sharingLimit(all[0], all).map((n) => n.id), ["a", "b"]);
    assert.deepEqual(sharingLimit(all[2], all).map((n) => n.id), ["c"]);
});

test("a number whose business isn't known is counted with the others, which only sends less", () => {
    const all = [num("a"), num("b", { business_id: null })];
    assert.equal(sharingLimit(all[0], all).length, 2);
    assert.equal(sharingLimit(all[1], all).length, 2);
});

test("the business id read with billing is used when the column is empty", () => {
    const all = [num("a", { business_id: null, payment: { business_id: "one" } }), num("b", { business_id: null, payment: { business_id: "two" } })];
    assert.equal(sharingLimit(all[0], all).length, 1);
});

test("the shared limit is the highest tier read, 250 when none is known", () => {
    assert.equal(sharedLimit([num("a"), num("b", { messaging_limit_tier: "TIER_2K" })]), 2000);
    assert.equal(sharedLimit([num("a", { messaging_limit_tier: null })]), 250);
});

test("a low rating stops campaigns and a medium one halves the day, unless protection is off", () => {
    assert.deepEqual(roomLeft({ limit: 250, used: 0, rating: ratingOf("RED"), protect: true }), { left: 0, why: "low_rating" });
    assert.equal(roomLeft({ limit: 250, used: 100, rating: ratingOf("YELLOW"), protect: true }).left, 25);
    assert.equal(roomLeft({ limit: 250, used: 130, rating: ratingOf("YELLOW"), protect: true }).why, "daily_limit");
    assert.equal(roomLeft({ limit: 250, used: 100, rating: ratingOf("RED"), protect: false }).left, 150);
    assert.equal(roomLeft({ limit: 250, used: 0, rating: ratingOf(null), protect: true }).left, 250);
});

test("follow-up conditions", () => {
    assert.equal(meetsCondition(null, { read: false, clicked: false }), true);
    assert.equal(meetsCondition("not_read", { read: true, clicked: false }), false);
    assert.equal(meetsCondition("read", { read: true, clicked: false }), true);
    assert.equal(meetsCondition("clicked", { read: true, clicked: false }), false);
    assert.equal(meetsCondition("not_clicked", { read: true, clicked: false }), true);
});

test("A/B: the same person keeps the same version, and the split is about even", () => {
    assert.equal(versionFor("enrolment-1", 1), versionFor("enrolment-1", 1));
    let b = 0;
    for (let i = 0; i < 2000; i++) if (versionFor(`3f2b9c1e-8a51-4a7e-9d52-${String(i).padStart(12, "0")}`, 1) === "b") b++;
    assert.ok(b > 800 && b < 1200, `b got ${b} of 2000`);
    assert.equal(versionB([]), null);
    assert.equal(versionB([{ template: "sales_x", params: ["1"] }])?.language, "en");
});

const counted = [
    { type: "BODY", text: "Hi {{1}}, see this." },
    { type: "BUTTONS", buttons: [{ type: "URL", text: "Open", url: "https://app.example.com/w/{{1}}" }, { type: "URL", text: "Other", url: "https://acme.com/p/{{1}}" }] },
];

test("a counted button is filled by the app, never asked of the person", () => {
    assert.equal(isTrackedUrl("https://app.example.com/w/{{1}}"), true);
    assert.equal(isTrackedUrl("https://acme.com/p/{{1}}"), false);
    assert.deepEqual(templateSlots({ components: counted }).map((s) => s.key), ["body:1", "url:1"]);
    assert.equal(buttonsOf(counted).length, 2);
    const sent = sendComponents({ components: counted }, ["Asha", "abc"], null, { 0: "TOKEN123" });
    assert.ok("components" in sent);
    const buttons = (sent as any).components.filter((c: any) => c.type === "button").sort((a: any, b: any) => Number(a.index) - Number(b.index));
    assert.deepEqual(buttons.map((b: any) => b.parameters[0].text), ["TOKEN123", "abc"]);
    assert.ok("missing" in sendComponents({ components: counted }, ["Asha", "abc"]));
});

test("chat files: what WhatsApp takes", () => {
    assert.equal(mediaProblem("image/png", 1000), null);
    assert.match(mediaProblem("image/png", 6 * 1024 * 1024)!, /too big/);
    assert.match(mediaProblem("image/gif", 10)!, /doesn't take/);
    assert.match(mediaProblem("application/pdf", 0)!, /empty/);
});

test("follow-up lists leave out people who replied or stopped", () => {
    const enrolments = [
        { id: "e1", lead_id: "l1", status: "sent" },
        { id: "e2", lead_id: "l2", status: "sent" },
        { id: "e3", lead_id: "l3", status: "sent" },
        { id: "e4", lead_id: "l4", status: "replied" },
        { id: "e5", lead_id: "l5", status: "unsubscribed" },
    ];
    const messages = [
        { campaign_lead_id: "e1", status: "read" },
        { campaign_lead_id: "e2", status: "delivered" },
        { campaign_lead_id: "e3", status: "read" },
        { campaign_lead_id: "e4", status: "read" },
        { campaign_lead_id: "e5", status: "read" },
    ];
    const clicks = [{ campaign_lead_id: "e3" }, { campaign_lead_id: "e4" }];
    assert.deepEqual(segmentLeads("clicked", enrolments, messages, clicks), ["l3"]);
    assert.deepEqual(segmentLeads("read", enrolments, messages, clicks), ["l1"]);
    assert.deepEqual(segmentLeads("unread", enrolments, messages, clicks), ["l2"]);
});

test("A/B results are counted per version", () => {
    const out = (contact: string, variant: string, status: string, cl: string) => ({ direction: "outbound", status, contact, campaign_lead_id: cl, meta: { step_order: 1, variant } });
    const results = computeVersionResults(
        [out("+1", "a", "read", "e1"), out("+2", "a", "delivered", "e2"), out("+3", "b", "read", "e3"), out("+4", "b", "failed", "e4"), { direction: "inbound", status: "received", contact: "+3", meta: {} }],
        [{ campaign_lead_id: "e1", step_order: 1 }],
    );
    assert.deepEqual(results, [
        { step_order: 1, version: "a", sent: 2, read: 1, replied: 0, clicked: 1 },
        { step_order: 1, version: "b", sent: 1, read: 1, replied: 1, clicked: 0 },
    ]);
});

test("the AI's verdict is read however it is wrapped, and nothing else is taken for one", () => {
    assert.deepEqual(readVerdict('```json\n{"verdict":"improve","points":["Say who you are."]}\n```'), { verdict: "improve", points: ["Say who you are."] });
    assert.deepEqual(readVerdict('{"verdict":"improve","points":[]}'), { verdict: "good", points: [] });
    assert.equal(readVerdict("Looks fine to me"), null);
    assert.equal(readVerdict('{"verdict":"maybe"}'), null);
});

test("preview robots aren't counted as clicks, and counting needs an https address", () => {
    assert.equal(isRobot("facebookexternalhit/1.1"), true);
    assert.equal(isRobot("WhatsApp/2.23.20 A"), true);
    assert.equal(isRobot(null), true);
    assert.equal(isRobot("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"), false);
    const before = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = "";
    process.env.WHATSAPP_WEBHOOK_BASE_URL = "";
    assert.equal(clickBase("http://localhost:3000"), null);
    assert.equal(clickBase("https://app.example.com/"), "https://app.example.com");
    process.env.NEXT_PUBLIC_APP_URL = before;
});

test("opt-in sources", () => {
    assert.equal(isOptInSource("website_form"), true);
    assert.equal(isOptInSource("toString"), false);
});

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
