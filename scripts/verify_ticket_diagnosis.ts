/**
 * A workspace health check is saved on each new support ticket and shown to the team.
 * Run: SUPABASE_URL=https://fake.supabase.co npx tsx scripts/verify_ticket_diagnosis.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import {
  attachTicketDiagnosis,
  compactDiagnosis,
  contextWithoutDiagnosis,
  diagnosisEmailHtml,
  diagnosisHeadline,
  readTicketDiagnosis,
  TICKET_DIAGNOSIS_MAX_FINDINGS,
} from '../lib/email/admin/ticket-diagnosis';
import type { WorkspaceDiagnosis } from '../lib/email/admin/diagnose';

const W = 'aaaaaaaa-1111-4111-8111-111111111111';
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';
const T = 'cccccccc-3333-4333-8333-333333333333';
const now = new Date('2026-12-17T09:00:00Z');

function fakeDiagnosis(n: { critical?: number; warning?: number; info?: number; failed?: number } = {}): WorkspaceDiagnosis {
  const findings: WorkspaceDiagnosis['findings'] = [];
  for (const [sev, count] of [['critical', n.critical || 0], ['warning', n.warning || 0], ['info', n.info || 0]] as const) {
    for (let i = 0; i < count; i++) {
      findings.push({
        id: `${sev}.${i}`,
        area: 'inboxes',
        severity: sev,
        title: `${sev} <b>${i}</b>`,
        detail: 'x'.repeat(900),
        customerMessage: `Message ${sev} ${i}`,
        fixes: [{ action: 'inbox.pause', label: 'Pause', targetId: 'z' }],
      });
    }
  }
  return {
    workspaceId: W,
    checkedAt: now.toISOString(),
    summary: { critical: n.critical || 0, warning: n.warning || 0, info: n.info || 0 },
    findings,
    checksRun: ['engine', 'inboxes'],
    checksFailed: Array.from({ length: n.failed || 0 }, (_, i) => `check${i}: boom`),
  };
}

async function main() {
  // 1. Compacting: capped, no fix buttons, long text clipped
  const big = compactDiagnosis(fakeDiagnosis({ critical: 2, warning: 20 }));
  assert.equal(big.findings.length, TICKET_DIAGNOSIS_MAX_FINDINGS);
  assert.equal(big.moreFindings, 22 - TICKET_DIAGNOSIS_MAX_FINDINGS);
  assert.equal(big.findings[0].detail.length, 600);
  assert.ok(!('fixes' in big.findings[0]));

  // 2. Saving on the ticket keeps the rest of context and is scoped to the workspace
  const db = createFakeSupabase({
    support_tickets: [
      { id: T, workspace_id: W, context: { workspace_name: 'Acme', guide_step: 'inboxes' }, auto_context: { activeTab: 'campaigns' } },
    ],
  });
  let calledWith: any[] = [];
  const saved = await attachTicketDiagnosis({
    db,
    opsDb: null,
    ticketId: T,
    workspaceId: W,
    now,
    diagnose: async (...args: any[]) => {
      calledWith = args;
      return fakeDiagnosis({ critical: 1, warning: 1, failed: 1 });
    },
  });
  assert.ok(saved);
  assert.equal(calledWith[2], W);
  const { data: row } = await db.from('support_tickets').select('*').eq('id', T).maybeSingle();
  assert.equal(row.context.workspace_name, 'Acme');
  assert.equal(row.context.guide_step, 'inboxes');
  assert.equal(row.context.diagnosis.summary.critical, 1);
  assert.deepEqual(row.auto_context, { activeTab: 'campaigns' }, 'customer-visible auto_context is left alone');

  const back = readTicketDiagnosis(row)!;
  assert.equal(back.findings.length, 2);
  assert.equal(back.checksFailed, 1);
  assert.equal(diagnosisHeadline(back), '1 urgent problem, 1 to look at');

  // 3. A ticket in another workspace is never written
  const dbOther = createFakeSupabase({ support_tickets: [{ id: T, workspace_id: OTHER, context: {} }] });
  const none = await attachTicketDiagnosis({ db: dbOther, opsDb: null, ticketId: T, workspaceId: W, diagnose: async () => fakeDiagnosis() });
  assert.equal(none, null);
  const { data: untouched } = await dbOther.from('support_tickets').select('*').eq('id', T).maybeSingle();
  assert.deepEqual(untouched.context, {});

  // 4. A slow or broken check never throws and leaves the ticket as it was
  const dbSlow = createFakeSupabase({ support_tickets: [{ id: T, workspace_id: W, context: { a: 1 } }] });
  const slow = await attachTicketDiagnosis({
    db: dbSlow,
    opsDb: null,
    ticketId: T,
    workspaceId: W,
    timeoutMs: 30,
    diagnose: () => new Promise((r) => setTimeout(() => r(fakeDiagnosis()), 500)),
  });
  assert.equal(slow, null);
  const broken = await attachTicketDiagnosis({
    db: dbSlow,
    opsDb: null,
    ticketId: T,
    workspaceId: W,
    diagnose: async () => {
      throw new Error('db down');
    },
  });
  assert.equal(broken, null);
  assert.equal(await attachTicketDiagnosis({ db: dbSlow, opsDb: null, ticketId: T, workspaceId: null }), null);
  const { data: same } = await dbSlow.from('support_tickets').select('*').eq('id', T).maybeSingle();
  assert.deepEqual(same.context, { a: 1 });

  // 5. Real checks against the fake database run end to end
  const dbReal = createFakeSupabase({
    support_tickets: [{ id: T, workspace_id: W, context: {} }],
    email_accounts: [
      { id: 'i1', workspace_id: W, email: 'sales@acme.io', is_active: true, status: 'needs_reconnect', connection_status: 'needs_reconnect' },
    ],
    campaigns: [],
    leads: [],
    webhooks: [],
  });
  const real = await attachTicketDiagnosis({ db: dbReal, opsDb: null, ticketId: T, workspaceId: W, now });
  assert.ok(real, 'real diagnosis attached');
  assert.ok(real!.findings.some((f) => f.id.startsWith('inbox.reconnect')), 'reconnect finding present');

  // 6. Reading back rejects junk
  assert.equal(readTicketDiagnosis(null), null);
  assert.equal(readTicketDiagnosis({ context: { diagnosis: 'nope' } }), null);
  assert.equal(readTicketDiagnosis({ context: { diagnosis: { checkedAt: 'x', findings: [{ title: 't', severity: 'bad' }] } } })!.findings.length, 0);
  assert.equal(diagnosisHeadline(compactDiagnosis(fakeDiagnosis())), 'No problems found');
  assert.equal(diagnosisHeadline(compactDiagnosis(fakeDiagnosis({ failed: 2 }))), 'No problems found, but some checks could not run');

  // 7. E-mail block escapes text; the JSON dump leaves the snapshot out
  const html = diagnosisEmailHtml(big);
  assert.match(html, /What we found when the ticket came in: 2 urgent problems, 20 to look at/);
  assert.ok(!html.includes('<b>0</b>'), 'finding titles are escaped');
  assert.match(html, /and 7 more on the ticket page/);
  assert.deepEqual(contextWithoutDiagnosis({ diagnosis: big, workspace_name: 'Acme' }), { workspace_name: 'Acme' });
  assert.deepEqual(contextWithoutDiagnosis(null), {});

  // 8. Wiring
  const emailRoute = fs.readFileSync('app/api/email/support/tickets/route.ts', 'utf8');
  assert.match(emailRoute, /await attachDiagnosisToTicket\(ticket\.id, workspace\.id\);\s*await notifySupportTeam/);
  assert.ok(!/select\([^)]*[\s,']context[,']/.test(emailRoute.replace(/auto_context/g, '')), 'customer routes never return context');
  const customerOne = fs.readFileSync('app/api/email/support/tickets/[ticketId]/route.ts', 'utf8');
  assert.ok(!/[\s,']context[,']/.test(customerOne.replace(/auto_context/g, '').replace(/context: \{ params/g, '')));
  const server = fs.readFileSync('lib/support/server.ts', 'utf8');
  assert.match(server, /await attachDiagnosisToTicket\(row\.id, s\.workspaceId\);/);
  assert.match(server, /diagnosis_html: diagnosis \? diagnosisEmailHtml\(diagnosis\) : ""/);
  assert.match(server, /contextWithoutDiagnosis\(/);
  const list = fs.readFileSync('app/api/email/admin/tickets/route.ts', 'utf8');
  assert.match(list, /diagnosis_summary: diagnosis \? diagnosis\.summary : null/);
  assert.match(list, /const \{ context: ctx, \.\.\.rest \} = t;/);
  const bench = fs.readFileSync('components/email/admin/AdminTicketWorkbench.tsx', 'utf8');
  assert.match(bench, /<TicketDiagnosisSnapshot/);
  for (const f of ['components/email/admin/TicketDiagnosisSnapshot.tsx', 'components/email/admin/AdminTicketsView.tsx']) {
    assert.ok(!/bg-popover/.test(fs.readFileSync(f, 'utf8')), `${f} has no bare bg-popover`);
  }

  console.log('ALL_TICKET_DIAGNOSIS_TESTS_PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
