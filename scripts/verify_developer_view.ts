/**
 * Developer portal → Enter workspace also covers the email pages (lib/email/developer-view.ts).
 * Run: npx tsx scripts/verify_developer_view.ts
 */
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';

process.env.PLATFORM_ADMIN_EMAILS = 'info@scalepods.co, ops@scalepods.co';
process.env.JWT_SECRET = 'test-secret-for-developer-view';
process.env.SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fake.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake';

const CLIENT_WS = '6fca95dd-4322-49dd-9f07-ddc857a300e2';
const OWN_WS = '205b9f16-39c4-4719-a9d9-329d06856df4';
const DEV_UID = '11111111-1111-4111-8111-111111111111';

// Fake PostgREST: workspaces + audit_logs only.
const inserts: any[] = [];
const workspaces: Record<string, any> = {
  [CLIENT_WS]: { id: CLIENT_WS, name: "Founder Test's Workspace", owner_id: '22222222-2222-4222-8222-222222222222', created_at: '2026-11-24T00:00:00Z' },
  [OWN_WS]: { id: OWN_WS, name: "ScalePods's Workspace", owner_id: DEV_UID, created_at: '2026-11-01T00:00:00Z' },
};
(globalThis as any).fetch = async (input: any, init: any = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const accept = String((init.headers && (init.headers.Accept || init.headers.accept || (init.headers.get && init.headers.get('accept')))) || '');
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/rest/v1/audit_logs' && (init.method || 'GET') === 'POST') {
    inserts.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 201 });
  }
  if (url.pathname === '/rest/v1/workspaces') {
    const id = (url.searchParams.get('id') || '').replace(/^eq\./, '');
    const rows = workspaces[id] ? [workspaces[id]] : [];
    if (accept.includes('vnd.pgrst.object')) return rows.length ? json(rows[0]) : json({ message: 'none' }, 406);
    return json(rows);
  }
  if (url.pathname === '/rest/v1/user_profiles') return json([]);
  return json([]);
};

const secret = new TextEncoder().encode(process.env.JWT_SECRET);
const sign = (claims: Record<string, unknown>) => new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(secret);
const req = (token: string | null, method = 'GET', path = '/api/email/campaigns') =>
  new Request(`https://app.test${path}`, { method, headers: token ? { cookie: `sp_workspace_id=${OWN_WS}; auth_token=${token}` } : {} });

async function main() {
  const dv = await import('../lib/email/developer-view');
  const { getActiveWorkspace } = await import('../lib/email/workspace');
  const { seedWorkspaceUserCache } = await import('../lib/email/workspace-users');

  const inside = await sign({ email: 'Info@ScalePods.co', userId: 'x', workspaceId: CLIENT_WS, homeWorkspaceId: OWN_WS, viewingAs: "Founder Test's Workspace" });
  const notInside = await sign({ email: 'info@scalepods.co', userId: 'x', workspaceId: OWN_WS });
  const customer = await sign({ email: 'someone@client.com', workspaceId: CLIENT_WS, viewingAs: 'x' });
  const forged = await new SignJWT({ email: 'info@scalepods.co', workspaceId: CLIENT_WS, viewingAs: 'x' })
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode('wrong-secret'));

  // 1. Token reading
  const view = await dv.developerViewFromToken(inside);
  assert.deepEqual(view, { workspaceId: CLIENT_WS, workspaceName: "Founder Test's Workspace", adminEmail: 'info@scalepods.co' });
  assert.equal(await dv.developerViewFromToken(notInside), null, 'not inside a workspace');
  assert.equal(await dv.developerViewFromToken(customer), null, 'not a platform admin');
  assert.equal(await dv.developerViewFromToken(forged), null, 'bad signature');
  assert.equal(await dv.developerViewFromToken(await sign({ email: 'info@scalepods.co', workspaceId: 'nope', viewingAs: 'x' })), null, 'bad id');
  console.log('PASS token reading');

  // 2. Only the same person's email session counts
  assert.ok(await dv.developerViewForEmail('info@scalepods.co', req(inside)));
  assert.equal(await dv.developerViewForEmail('abeer@scalepods.co', req(inside)), null);
  assert.equal(await dv.developerViewForEmail('', req(inside)), null);
  seedWorkspaceUserCache(DEV_UID, 'info@scalepods.co');
  seedWorkspaceUserCache('33333333-3333-4333-8333-333333333333', 'abeer@scalepods.co');
  assert.ok(await dv.developerViewForUserId(DEV_UID, req(inside)));
  assert.equal(await dv.developerViewForUserId('33333333-3333-4333-8333-333333333333', req(inside)), null);
  console.log('PASS matches the same person only');

  // 3. getActiveWorkspace returns the entered workspace, even with the own-workspace cookie set
  const user: any = { id: DEV_UID, email: 'info@scalepods.co' };
  const ws = await getActiveWorkspace({} as any, user, req(inside));
  assert.equal(ws.id, CLIENT_WS);
  console.log('PASS email pages act on the entered workspace');

  // 4. Changes are logged once per request; reads and telemetry are not
  await dv.logDeveloperChange(view!, req(inside, 'GET'));
  assert.equal(inserts.length, 0);
  const post = req(inside, 'POST', '/api/email/campaigns/abc/launch');
  await dv.logDeveloperChange(view!, post);
  await dv.logDeveloperChange(view!, post);
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].workspace_id, CLIENT_WS);
  assert.equal(inserts[0].actor_email, 'info@scalepods.co');
  assert.equal(inserts[0].action, 'admin.email_change');
  assert.deepEqual(inserts[0].metadata, { method: 'POST', path: '/api/email/campaigns/abc/launch' });
  await dv.logDeveloperChange(view!, req(inside, 'POST', '/api/email/telemetry'));
  assert.equal(inserts.length, 1);
  console.log('PASS changes are logged');

  // 5. Fewer hoops: ticket and reason are optional on admin fixes
  const { requireTicketAndReason } = await import('../lib/email/support-attachments');
  assert.deepEqual(requireTicketAndReason({}), { ticketId: 'no ticket', reason: 'Developer fix' });
  assert.deepEqual(requireTicketAndReason({ ticketId: ' SP-11 ', reason: ' reconnect ' }), { ticketId: 'SP-11', reason: 'reconnect' });
  const auth = (await import('node:fs')).readFileSync('lib/email/admin/auth.ts', 'utf8');
  assert.match(auth, /options\.stepUp && process\.env\.ADMIN_STEP_UP_MFA === 'on'/);
  console.log('PASS ticket, reason and the second code are optional');

  console.log('ALL_DEVELOPER_VIEW_TESTS_PASS');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
