import assert from "node:assert/strict";
import { classifyReply } from "../lib/whatsapp/notify";
import { computeDeliveryFunnel, computeVersionResults } from "../lib/whatsapp/funnel";
import { aggregateEnrolmentCounts } from "../lib/whatsapp/campaign-admin";

let passed = 0;
function test(name: string, fn: () => void) {
    fn();
    passed++;
}

// Item 12: Reply alert classification for callback, meeting, question, positive, negative, ooo
test("classifyReply detects callback, meeting, question, positive, negative, ooo, and keywords", () => {
    const cb = classifyReply("Can you call me back tomorrow afternoon?");
    assert.equal(cb.subtype, "callback");
    assert.equal(cb.category, "positive");

    const mtg = classifyReply("Let's schedule a demo for Tuesday");
    assert.equal(mtg.subtype, "meeting");
    assert.equal(mtg.category, "positive");

    const q = classifyReply("Does this integrate with our CRM?");
    assert.equal(q.subtype, "question");
    assert.equal(q.category, "all");

    const pos = classifyReply("Sounds interesting, tell me the pricing");
    assert.equal(pos.subtype, "positive");
    assert.equal(pos.category, "positive");

    const neg = classifyReply("Not interested, please remove me");
    assert.equal(neg.subtype, "negative");
    assert.equal(neg.category, "negative");

    const ooo = classifyReply("I am out of office until Monday");
    assert.equal(ooo.subtype, "ooo");
    assert.equal(ooo.category, "ooo");

    const kw = classifyReply("We have urgent budget approved", "urgent, contract");
    assert.equal(kw.subtype, "positive");
    assert.equal(kw.matched, "urgent");
});

// Item 15: Delivery funnel matches hand count exactly
test("computeDeliveryFunnel matches exact hand count and failure breakdown", () => {
    const funnel = computeDeliveryFunnel([
        { direction: "outbound", status: "sent" },
        { direction: "outbound", status: "delivered" },
        { direction: "outbound", status: "read" },
        { direction: "outbound", status: "replied" },
        { direction: "outbound", status: "failed", error: "not on whatsapp", meta: { error_code: 131026 } },
        { direction: "outbound", status: "failed", error: "not on whatsapp", meta: { error_code: 131026 } },
        { direction: "outbound", status: "failed", error: "rate limit", meta: { error_code: 130429 } },
        { direction: "inbound", status: "received" },
    ]);

    assert.equal(funnel.sent, 4);
    assert.equal(funnel.delivered, 3); // delivered + read + replied
    assert.equal(funnel.read, 2); // read + replied
    assert.equal(funnel.replied, 1);
    assert.equal(funnel.failed, 3);
    assert.equal(funnel.delivered_pct, 75);
    assert.equal(funnel.read_pct, 50);
    assert.equal(funnel.replied_pct, 25);
    assert.equal(funnel.failed_pct, 42.9); // 3 / 7 attempted
    assert.equal(funnel.failures_by_reason.length, 2);
    assert.equal(funnel.failures_by_reason[0].category, "not_on_whatsapp");
    assert.equal(funnel.failures_by_reason[0].count, 2);
    assert.equal(funnel.failures_by_reason[1].count, 1);
});

test("computeDeliveryFunnel handles empty input without NaN", () => {
    const funnel = computeDeliveryFunnel([]);
    assert.equal(funnel.sent, 0);
    assert.equal(funnel.delivered_pct, 0);
    assert.equal(funnel.read_pct, 0);
    assert.equal(funnel.replied_pct, 0);
    assert.equal(funnel.failed_pct, 0);
    assert.deepEqual(funnel.failures_by_reason, []);
});

test("aggregateEnrolmentCounts aggregates multiple campaigns accurately in one pass", () => {
    const out = aggregateEnrolmentCounts(
        ["c1", "c2", "c3"],
        [
            { campaign_id: "c1", status: "pending", next_send_at: "2026-12-25T00:00:00Z" },
            { campaign_id: "c1", status: "sent", next_send_at: "2026-12-26T00:00:00Z" },
            { campaign_id: "c1", status: "sent", next_send_at: null },
            { campaign_id: "c1", status: "replied", next_send_at: null },
            { campaign_id: "c1", status: "failed", next_send_at: null },
            { campaign_id: "c2", status: "unsubscribed", next_send_at: null },
            { campaign_id: "c2", status: "queued", next_send_at: "2026-12-25T00:00:00Z" },
            // unknown campaign row is ignored
            { campaign_id: "other", status: "sent", next_send_at: null },
        ],
    );

    assert.equal(out.c1.total, 5);
    assert.equal(out.c1.pending, 1);
    assert.equal(out.c1.sent, 2);
    assert.equal(out.c1.finished, 1);
    assert.equal(out.c1.replied, 1);
    assert.equal(out.c1.failed, 1);

    assert.equal(out.c2.total, 2);
    assert.equal(out.c2.unsubscribed, 1);
    assert.equal(out.c2.queued, 1);
    assert.equal(out.c2.finished, 0);

    assert.equal(out.c3.total, 0);
    assert.equal(out.c3.finished, 0);
});

test("funnel and A/B version counts align with campaign_leads replied status", () => {
    const msgs = [
        { direction: "outbound", status: "delivered", contact: "+911", campaign_lead_id: "cl-1", meta: { step_order: 1, variant: "a" } },
        { direction: "outbound", status: "delivered", contact: "+912", campaign_lead_id: "cl-2", meta: { step_order: 1, variant: "a" } },
        { direction: "outbound", status: "delivered", contact: "+913", campaign_lead_id: "cl-3", meta: { step_order: 1, variant: "a" } },
    ];
    // Reply stopped cl-2 without quoting our template, so no inbound row has this campaign_id
    const funnel = computeDeliveryFunnel(msgs, { repliedLeads: 1 });
    assert.equal(funnel.sent, 3);
    assert.equal(funnel.replied, 1);
    assert.equal(funnel.replied_pct, 33.3);
    const versions = computeVersionResults(msgs, [], ["cl-2"]);
    assert.equal(versions.length, 1);
    assert.equal(versions[0].sent, 3);
    assert.equal(versions[0].replied, 1);
});

console.log(`${passed} passed, 0 failed`);
