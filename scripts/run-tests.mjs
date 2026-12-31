// Runs every offline check in scripts/ (test_* and verify_*) and fails if any of them fails.
// Run: npm test            all of them
//      npm test -- reply   only files whose name contains "reply"
// The tests get none of your environment variables or .env files, and no network.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(scripts);
const tsxPackage = createRequire(import.meta.url).resolve('tsx/package.json');
const tsx = path.join(path.dirname(tsxPackage), 'dist', 'cli.mjs');
const guard = path.join(scripts, 'fixtures', 'no-network.cjs').replaceAll('\\', '/');

// Need a running app, real keys or a real provider, so they stay manual.
const MANUAL = {
  'test_agent_email.ts': 'real database and AI',
  'test_agent_whatsapp.ts': 'real AI',
  'verify_admin_ops_phase1.mjs': 'running app and database',
  'verify_phase4_security.mjs': 'running app, database and a browser',
  'verify_prospeo_live.ts': 'spends real Prospeo credits',
  'verify_slice27_razorpay.mjs': 'running app and database',
  'verify_test_send_e2e.mjs': 'running app and database',
};

const only = process.argv.slice(2);
const files = readdirSync(scripts)
  .filter((f) => /^(test|verify)_.*\.(ts|cjs|mjs)$/.test(f) && !MANUAL[f])
  .filter((f) => !only.length || only.some((part) => f.includes(part)))
  .sort();

const env = { CI: 'true', SUPABASE_URL: 'https://fake.supabase.co', NODE_OPTIONS: `--require "${guard}"` };
for (const key of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR']) {
  if (process.env[key]) env[key] = process.env[key];
}

const TIMEOUT_MS = 180_000;
// Some older checks print FAIL or CRASH without setting an exit code.
const PRINTED_FAILURE = /^\s*(FAIL|CRASH)\b/m;

function run(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [tsx, path.join(scripts, file)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    const timer = setTimeout(() => {
      output += `\nTimed out after ${TIMEOUT_MS / 1000}s`;
      child.kill('SIGKILL');
    }, TIMEOUT_MS);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ file, ok: code === 0 && !PRINTED_FAILURE.test(output), output, seconds: (Date.now() - started) / 1000 });
    });
  });
}

const queue = [...files];
const failed = [];
const workers = Array.from({ length: Math.min(os.availableParallelism(), 6) }, async () => {
  while (queue.length) {
    const result = await run(queue.shift());
    console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.file} (${result.seconds.toFixed(1)}s)`);
    if (!result.ok) failed.push(result);
  }
});
await Promise.all(workers);

for (const f of failed) console.log(`\n----- ${f.file} -----\n${f.output.trim().split('\n').slice(-40).join('\n')}`);
console.log(`\n${files.length - failed.length} of ${files.length} test files passed, ${Object.keys(MANUAL).length} manual ones not run.`);
process.exit(failed.length || !files.length ? 1 : 0);
