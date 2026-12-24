import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { escapeCsvCell } from "../lib/email/workspace-audit";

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

const PROTECTED_TABLES = [
    "global_blocklist",
    "leads",
    "campaigns",
    "campaign_steps",
    "campaign_leads",
    "whatsapp_connections",
    "whatsapp_templates",
    "channel_messages",
];

test("data-pruning never deletes from protected compliance or customer tables", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "lib/email/data-pruning.ts"), "utf8");
    const deleteCalls = [...src.matchAll(/deleteOlderInBatch\s*\(\s*\w+\s*,\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.ok(deleteCalls.length > 0, "expected deleteOlderInBatch calls in data-pruning.ts");
    for (const table of deleteCalls) {
        assert.ok(!PROTECTED_TABLES.includes(table), `data-pruning must never delete from protected table: ${table}`);
    }
    assert.ok(!/\.from\(['"]global_blocklist['"]\)/.test(src), "data-pruning must never touch global_blocklist");
});

test("WhatsApp migrations contain no destructive DROP TABLE or TRUNCATE statements", () => {
    const dir = path.join(process.cwd(), "supabase/migrations/whatsapp");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql"));
    assert.ok(files.length >= 10, "expected WhatsApp migration files");
    for (const file of files) {
        const sql = fs.readFileSync(path.join(dir, file), "utf8");
        assert.ok(!/\bdrop\s+table\b/i.test(sql), `${file} contains DROP TABLE`);
        assert.ok(!/\btruncate\b/i.test(sql), `${file} contains TRUNCATE`);
    }
});

test("escapeCsvCell neutralizes spreadsheet formula injection", () => {
    assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
    assert.equal(escapeCsvCell("+123456"), "'+123456");
    assert.equal(escapeCsvCell("-10+20"), "'-10+20");
    assert.equal(escapeCsvCell("@SUM(A1:A2)"), "'@SUM(A1:A2)");
    assert.equal(escapeCsvCell('hello, "world"'), '"hello, ""world"""');
    assert.equal(escapeCsvCell("Normal Name"), "Normal Name");
});

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
