import assert from "node:assert/strict";
import { countDistinctContacts } from "../lib/platform/dashboard-overview";

let passed = 0;
function test(name: string, fn: () => void) {
    fn();
    passed++;
    console.log("ok", name);
}

test("multiple inbound messages from one contact count as 1 conversation", () => {
    const rows = [
        { contact: "+919876543210" },
        { contact: "+919876543210" },
        { contact: "+919876543210" },
    ];
    assert.equal(countDistinctContacts(rows), 1);
});

test("distinct contacts count separately and blanks/nulls are ignored", () => {
    const rows = [
        { contact: "+919876543210" },
        { contact: "+911234567890" },
        { contact: "  +919876543210  " },
        { contact: "" },
        { contact: "   " },
        { contact: null },
        { contact: undefined },
    ];
    assert.equal(countDistinctContacts(rows), 2);
});

test("empty inbound list returns 0", () => {
    assert.equal(countDistinctContacts([]), 0);
});

console.log(`${passed} passed, 0 failed`);
