/** Run: npx tsx scripts/test_input_limits.ts */
import assert from "node:assert/strict";
import { MAX, inputProblem, nameProblem, plainIssue } from "../lib/validation/limits";

let n = 0;
const ok = (value: unknown, label: string) => { n++; assert.equal(value, null, `${label}: expected to pass, got ${value}`); };
const bad = (value: unknown, label: string) => { n++; assert.equal(typeof value, "string", `${label}: expected to be refused`); };

// ordinary names, in any language, with apostrophes and the punctuation people use
for (const name of ["December follow-up", "O'Brien's list", "Zoë & Søren (Q1)", "दिसंबर अभियान", "مرحبا", "東京 2026", "[PROD] Nov 28 -> Mon 30", "Naveen | ScalePods", "🚀 launch", 'The "best" leads', "50% off: round #2!"]) ok(nameProblem(name), name);
for (const name of ["'; DROP TABLE campaigns; --", "<script>alert(1)</script>", "${7*7}", "c:\\Windows\\system.ini", "`id`", "a\nb", "a\u0000b", "'--", "x".repeat(151)]) bad(nameProblem(name), name);
ok(nameProblem("x".repeat(150)), "150 characters");
ok(nameProblem(undefined), "absent");
ok(nameProblem("   "), "blank is for the route to refuse");

// lengths by field, at any depth
ok(inputProblem({ subject: "s".repeat(500), body: "b".repeat(100_000) }), "at the limit");
bad(inputProblem({ subject: "s".repeat(501) }), "long subject");
bad(inputProblem({ steps: [{ variants: [{ subject: "s".repeat(501) }] }] }), "nested");
bad(inputProblem({ first_name: "p".repeat(201) }), "a paragraph as a first name");
bad(inputProblem({ email: "a".repeat(300) + "@x.com" }), "long email");
bad(inputProblem({ labels: ["x".repeat(201)] }), "long label in a list");
bad(inputProblem({ whatever: "x".repeat(MAX.other + 1) }), "unlisted field");
ok(inputProblem({ to: Array(50).fill("someone@example.com").join(", ") }), "many addresses");

// message text may hold anything a person would write, SQL and HTML included
ok(inputProblem({ body: "Run DROP TABLE; <b>bold</b> {{first_name}} c:\\x", bodyHtml: "<p>hi</p>" }), "code in a message");
ok(inputProblem({ body: "line one\nline two 👍" }), "lines and emoji");

// things Postgres would refuse later
bad(inputProblem({ body: "a\u0000b" }), "NUL");
bad(inputProblem({ note: "half \ud83d" }), "half an emoji");
bad(inputProblem({ subject: "hello\r\nBcc: x@y.com" }), "line break in a subject");

// imported rows and files keep their own limits
ok(inputProblem({ leads: [{ company: "x".repeat(5000) }], csvText: "y".repeat(500_000), attachments: [{ content: "z".repeat(300_000) }] }), "imports and files");

// per-route rules
bad(inputProblem({ name: "a;b" }, { names: { name: "Campaign name" } }), "name rule");
ok(inputProblem({ name: "a;b" }), "no name rule unless a route asks");
bad(inputProblem({ name: "x".repeat(81) }, { names: { name: "Key name" }, limits: { name: 80 } }), "tighter limit");
ok(inputProblem({ content: "x".repeat(500_000) }, { limits: { content: 1_000_000 } }), "looser limit");
assert.equal(inputProblem({ campaignName: "x".repeat(151) }, { names: { campaignName: "Campaign name" } }), "Campaign name is too long. Keep it to 150 characters or fewer.");
n++;

assert.equal(plainIssue({ issues: [{ code: "too_big", origin: "string", maximum: 1024, path: ["bodyText"], message: "Too big: expected string" }] }), "Message is too long. Keep it to 1,024 characters or fewer.");
assert.equal(plainIssue({ issues: [{ code: "invalid_type", path: ["x"], message: "Invalid input" }] }, "Check it."), "Check it.");
assert.equal(plainIssue({ issues: [{ code: "custom", path: [], message: "Pick at least one day." }] }), "Pick at least one day.");
n += 3;

console.log(`${n} input limit checks passed`);
