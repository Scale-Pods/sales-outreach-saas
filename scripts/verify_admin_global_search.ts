/**
 * One admin search box across workspaces, people, mailboxes, campaigns, leads and tickets.
 * Run: SUPABASE_URL=https://fake.supabase.co npx tsx scripts/verify_admin_global_search.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createFakeSupabase } = require('./fixtures/fake-supabase.cjs');
import {
  auditableQuery,
  likePattern,
  parseAdminSearch,
  PER_KIND_LIMIT,
  runAdminSearch,
  SearchUser,
} from '../lib/email/admin/global-search';

const W1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const W2 = 'bbbbbbbb-2222-4222-8222-222222222222';
const U1 = 'cccccccc-3333-4333-8333-333333333333';
const U2 = 'dddddddd-4444-4444-8444-444444444444';
const L1 = 'eeeeeeee-5555-4555-8555-555555555555';
const T1 = 'ffffffff-6666-4666-8666-666666666666';
const C1 = '99999999-7777-4777-8777-777777777777';
const A1 = '88888888-8888-4888-8888-888888888888';

function world() {
  return createFakeSupabase({
    workspaces: [
      { id: W1, name: 'Acme Growth', owner_id: U1, created_at: '2026-12-01T00:00:00Z' },
      { id: W2, name: 'Bolt Labs', owner_id: U2, created_at: '2026-12-02T00:00:00Z' },
    ],
    workspace_members: [
      { workspace_id: W1, user_id: U1 },
      { workspace_id: W2, user_id: U1 },
      { workspace_id: W2, user_id: U2 },
    ],
    workspace_subscriptions: [{ workspace_id: W2, razorpay_subscription_id: 'sub_ABC123' }],
    email_accounts: [
      { id: A1, workspace_id: W1, email: 'sales@acmegrowth.io', provider: 'gmail', status: 'connected', is_active: true, credentials_encrypted: 'SECRET' },
    ],
    campaigns: [{ id: C1, workspace_id: W1, name: 'Acme December push', status: 'active', created_at: '2026-12-03T00:00:00Z' }],
    leads: [
      { id: L1, workspace_id: W1, email: 'priya@bigcorp.com', first_name: 'Priya', last_name: 'Shah', company: 'BigCorp', verification_status: 'valid' },
      { id: 'l2', workspace_id: W2, email: 'jo@acmegrowth.io', first_name: 'Jo', last_name: 'Lee', company: 'Acme Partners', verification_status: 'valid' },
    ],
    support_tickets: [
      { id: T1, workspace_id: W2, ticket_number: 3, global_number: 12, subject: 'Emails not sending', status: 'open', user_email: 'owner@boltlabs.dev', created_at: '2026-12-10T00:00:00Z' },
      { id: 't2', workspace_id: W1, ticket_number: 12, global_number: 40, subject: 'Billing question', status: 'resolved', user_email: 'founder@acmegrowth.io', created_at: '2026-12-11T00:00:00Z' },
    ],
  });
}

const users: SearchUser[] = [
  { id: U1, email: 'founder@acmegrowth.io', user_metadata: { full_name: 'Ravi Kumar' } },
  { id: U2, email: 'owner@boltlabs.dev', user_metadata: { name: 'Sam Bolt' } },
];
let listUsersCalls = 0;
const listUsers = async () => {
  listUsersCalls += 1;
  return users;
};

async function main() {
  // 1. Parsing
  assert.equal(parseAdminSearch('').kind, 'empty');
  assert.equal(parseAdminSearch(`  ${W1.toUpperCase()} `).kind, 'uuid');
  assert.equal(parseAdminSearch(W1.toUpperCase()).uuid, W1);
  assert.deepEqual(parseAdminSearch('SP-12'), { text: 'SP-12', kind: 'ticket', ticketNumber: 12, ticketIsGlobal: true });
  assert.equal(parseAdminSearch('sp12').ticketIsGlobal, true);
  assert.deepEqual(parseAdminSearch('#3'), { text: '#3', kind: 'ticket', ticketNumber: 3, ticketIsGlobal: false });
  assert.equal(parseAdminSearch('12').kind, 'ticket');
  assert.equal(parseAdminSearch('sub_ABC123').kind, 'subscription');
  assert.equal(parseAdminSearch('Priya@BigCorp.com').text, 'priya@bigcorp.com');
  assert.equal(parseAdminSearch('acme').kind, 'text');
  assert.equal(parseAdminSearch('x'.repeat(500)).text.length, 120);

  // 2. Pattern safety: wildcards escaped, PostgREST syntax characters dropped
  assert.equal(likePattern('50%_off'), '%50\\%\\_off%');
  assert.equal(likePattern('a,b(c)"d"*'), '%a b c  d%');

  // 3. Audit log never stores a full email
  assert.equal(auditableQuery(parseAdminSearch('priya@bigcorp.com')), 'pr***@bigcorp.com');
  assert.equal(auditableQuery(parseAdminSearch('Acme Growth')), 'Acme Growth');
  assert.equal(auditableQuery(parseAdminSearch('see jo@acmegrowth.io please')), 'see jo***@acmegrowth.io please');

  // 4. Text search: workspace, person by name, mailbox, campaign, lead by company and email
  const db = world();
  const acme = await runAdminSearch('acme', { db, listUsers });
  assert.deepEqual(acme.groups.workspace.map((h) => h.id), [W1]);
  assert.equal(acme.groups.workspace[0].href, `/admin/email/workspaces/${W1}`);
  assert.deepEqual(acme.groups.user.map((h) => h.id), [U1], 'account email contains acme');
  assert.match(acme.groups.user[0].subtitle, /Ravi Kumar · In 2 workspaces/);
  assert.deepEqual(acme.groups.inbox.map((h) => h.id), [A1]);
  assert.equal(acme.groups.inbox[0].href, `/admin/email/workspaces/${W1}?tab=inboxes`);
  assert.match(acme.groups.inbox[0].subtitle, /Acme Growth/);
  assert.deepEqual(acme.groups.campaign.map((h) => h.id), [C1]);
  assert.deepEqual(acme.groups.lead.map((h) => h.id), ['l2'], 'one lead, found by both email and company, listed once');
  assert.equal(acme.groups.lead[0].title, 'jo***@acmegrowth.io', 'lead email masked');
  assert.match(acme.groups.lead[0].subtitle, /J\*\*\* L\*\*\*/);
  assert.equal(acme.groups.lead[0].href, `/admin/email/workspaces/${W2}?tab=trace`);
  assert.equal(acme.total, 5);
  assert.ok(!JSON.stringify(acme).includes('SECRET'), 'no secret column ever selected');

  // 5. Person found by display name only
  const ravi = await runAdminSearch('ravi', { db, listUsers });
  assert.deepEqual(ravi.groups.user.map((h) => h.id), [U1]);
  assert.equal(ravi.groups.user[0].title, 'founder@acmegrowth.io');

  // 6. Email search: account, mailbox, lead (masked), tickets raised from that address
  const founder = await runAdminSearch('founder@acmegrowth.io', { db, listUsers });
  assert.deepEqual(founder.groups.user.map((h) => h.id), [U1]);
  assert.deepEqual(founder.groups.ticket.map((h) => h.id), ['t2']);
  assert.equal(founder.groups.workspace.length, 0, 'emails do not match workspace names');
  const priya = await runAdminSearch('priya@bigcorp.com', { db, listUsers });
  assert.deepEqual(priya.groups.lead.map((h) => h.title), ['pr***@bigcorp.com']);
  assert.equal(priya.groups.user.length, 0);

  // 7. Ticket numbers: SP-12 is only the global number; #12 / 12 also matches a workspace's own #12
  const sp12 = await runAdminSearch('SP-12', { db, listUsers });
  assert.deepEqual(sp12.groups.ticket.map((h) => h.id), [T1]);
  assert.equal(sp12.groups.ticket[0].title, 'SP-12 Emails not sending');
  assert.equal(sp12.groups.ticket[0].href, `/admin/email/tickets/${T1}`);
  assert.match(sp12.groups.ticket[0].subtitle, /Bolt Labs/);
  const twelve = await runAdminSearch('#12', { db, listUsers });
  assert.deepEqual(twelve.groups.ticket.map((h) => h.id).sort(), [T1, 't2'].sort());
  const callsBefore = listUsersCalls;
  await runAdminSearch('#12', { db, listUsers });
  assert.equal(listUsersCalls, callsBefore, 'ticket numbers do not load every account');

  // 8. UUID: finds the exact record of any kind
  assert.deepEqual((await runAdminSearch(W2, { db, listUsers })).groups.workspace.map((h) => h.title), ['Bolt Labs']);
  assert.deepEqual((await runAdminSearch(L1, { db, listUsers })).groups.lead.map((h) => h.id), [L1]);
  assert.deepEqual((await runAdminSearch(T1, { db, listUsers })).groups.ticket.map((h) => h.id), [T1]);
  assert.deepEqual((await runAdminSearch(C1, { db, listUsers })).groups.campaign.map((h) => h.id), [C1]);
  assert.deepEqual((await runAdminSearch(A1, { db, listUsers })).groups.inbox.map((h) => h.id), [A1]);
  const byUser = await runAdminSearch(U2, { db, listUsers });
  assert.deepEqual(byUser.groups.user.map((h) => h.id), [U2]);
  assert.equal(byUser.groups.user[0].href, `/admin/email/workspaces/${W2}`);

  // 9. Razorpay subscription id finds the workspace
  assert.deepEqual((await runAdminSearch('sub_ABC123', { db, listUsers })).groups.workspace.map((h) => h.id), [W2]);

  // 10. Too short or nothing: no queries, empty result
  const short = await runAdminSearch('a', { db, listUsers });
  assert.equal(short.total, 0);
  const none = await runAdminSearch('zzz-nothing', { db, listUsers });
  assert.equal(none.total, 0);

  // 11. A failing table or account list never breaks the rest
  const broken = {
    from: (t: string) => (t === 'leads' ? { select: () => { throw new Error('boom'); } } : db.from(t)),
  };
  const partial = await runAdminSearch('acme', {
    db: broken,
    listUsers: async () => {
      throw new Error('auth down');
    },
  });
  assert.equal(partial.groups.lead.length, 0);
  assert.equal(partial.groups.user.length, 0);
  assert.equal(partial.groups.workspace.length, 1);

  // 12. Each kind is capped
  const many = createFakeSupabase({
    workspaces: Array.from({ length: 20 }, (_, i) => ({ id: `w${i}`, name: `Acme ${i}`, created_at: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00Z` })),
  });
  assert.equal((await runAdminSearch('acme', { db: many })).groups.workspace.length, PER_KIND_LIMIT);

  // 13. Route and page wiring
  const route = fs.readFileSync('app/api/email/admin/search/route.ts', 'utf8');
  assert.match(route, /withAdminAction/);
  assert.match(route, /perm: 'workspace.inspect'/);
  assert.match(route, /auditableQuery\(parsed\)/, 'audit reason uses the masked query');
  const overview = fs.readFileSync('components/email/admin/AdminOverviewView.tsx', 'utf8');
  assert.match(overview, /<AdminGlobalSearch \/>/);
  const box = fs.readFileSync('components/email/admin/AdminGlobalSearch.tsx', 'utf8');
  assert.ok(!/bg-popover/.test(box), 'no bare bg-popover');
  assert.match(box, /\/api\/email\/admin\/search\?q=/);

  console.log('ALL_ADMIN_GLOBAL_SEARCH_TESTS_PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
