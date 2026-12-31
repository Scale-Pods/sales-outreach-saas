/**
 * No two database scripts in a folder share a number, so "what has run" can be told apart.
 * Run: npm test -- migration_numbers
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const dir = path.resolve(__dirname, '..', 'supabase/migrations');

const clashes = [];
for (const folder of fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isDirectory())) {
  const seen = new Map();
  for (const file of fs.readdirSync(path.join(dir, folder)).filter((f) => f.endsWith('.sql'))) {
    const number = file.split('_')[0];
    // dated names (20261214_…) may share a day; numbered ones (047_…) may not share a number
    if (number.length === 8) continue;
    if (seen.has(number)) clashes.push(`${folder}: ${seen.get(number)} and ${file}`);
    seen.set(number, file);
  }
}
assert.deepStrictEqual(clashes, []);
console.log('ok every numbered script has its own number');
