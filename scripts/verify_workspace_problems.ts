/**
 * Developer portal → workspace → Problems: voice problems and the one-click fixes next to them.
 * Run: npx tsx scripts/verify_workspace_problems.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { voiceProblems } from '../lib/admin/problems';

const d = {
  attempts: [
    { id: 'a1', call_no: 3, status: 'failed', error: 'Twilio 21215', updated_at: '2026-12-17T08:00:00Z' },
    { id: 'a2', call_no: 4, status: 'completed', updated_at: '2026-12-17T09:00:00Z' },
  ],
  agents: [{ id: 'g1', name: 'Sales bot', last_error: 'Deploy failed', updated_at: '2026-12-16T00:00:00Z' }, { id: 'g2', name: 'Ok bot', last_error: null }],
  kb: [
    { id: 'k1', title: 'Pricing', url: 'https://x.test', status: 'failed', error: 'timeout', updated_at: '2026-12-15T00:00:00Z' },
    { id: 'k2', title: 'Doc', url: null, kind: 'file', status: 'error', error: 'bad pdf', updated_at: '2026-12-14T00:00:00Z' },
    { id: 'k3', title: 'Fine', url: 'https://y.test', status: 'ready' },
  ],
  credentials: [{ provider: 'vapi', label: 'default', status: 'invalid', last_error: '401', updated_at: '2026-12-13T00:00:00Z' }, { provider: 'twilio', status: 'verified' }],
  runs: [{ workflow: 'post_call', event: 'end', status: 'failed', summary: 'n8n 500', created_at: '2026-12-12T00:00:00Z' }, { workflow: 'x', event: 'y', status: 'ok', created_at: '2026-12-12T00:00:00Z' }],
};

const p = voiceProblems(d);
assert.deepEqual(p.map((x) => x.kind), ['call', 'agent', 'knowledge', 'knowledge', 'credential', 'workflow'], 'newest first, healthy rows left out');
assert.deepEqual(p[0].fix, { label: 'Retry', body: { action: 'retry_attempt', attemptId: 'a1' } });
assert.deepEqual(p[1].fix, { label: 'Clear error', body: { action: 'clear_agent_error', agentId: 'g1' } });
assert.deepEqual(p[2].fix, { label: 'Crawl again', body: { action: 'recrawl_kb', sourceId: 'k1' } });
assert.equal(p[3].fix, undefined, 'a file source cannot be crawled again');
assert.equal(p[4].fix, undefined, 'keys are fixed inside the workspace');
assert.deepEqual(voiceProblems({}), []);
assert.deepEqual(voiceProblems(null), []);
console.log('PASS voice problems');

// The fixes the tab offers must exist on the actions route
const actions = fs.readFileSync('app/api/admin/workspaces/[id]/actions/route.ts', 'utf8');
for (const a of ['retry_attempt', 'retry_failed', 'clear_agent_error', 'recrawl_kb']) assert.match(actions, new RegExp(`case "${a}"`));
// Tab is wired, sidebar is one console
const detail = fs.readFileSync('components/admin/portal/workspace-detail.tsx', 'utf8');
assert.match(detail, /tab === "problems" && <WorkspaceProblems/);
const shell = fs.readFileSync('components/admin/portal/shell.tsx', 'utf8');
assert.ok(!/Email · 2FA/.test(shell), 'one console, no separate email section');
assert.match(shell, /Health & problems/);
assert.ok(!/bg-popover/.test(fs.readFileSync('components/admin/portal/workspace-problems.tsx', 'utf8')));
console.log('PASS console wiring');
console.log('ALL_WORKSPACE_PROBLEMS_TESTS_PASS');
