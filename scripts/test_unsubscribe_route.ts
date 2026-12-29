/**
 * Offline check of the unsubscribe link a lead gets: the real route handlers on a stand-in database.
 * Run: npx tsx scripts/test_unsubscribe_route.ts
 */
import assert from 'node:assert/strict';
import { generateUnsubscribeToken } from '../lib/email/unsubscribe';

process.env.UNSUBSCRIBE_TOKEN_SECRET = 'test-unsubscribe-route-secret-32chars';
process.env.SUPABASE_URL = 'https://fake.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake';

type Write = { table: string; op: string; row: any; filters: unknown[][] };
const writes: Write[] = [];
const WS = '11111111-1111-4111-8111-111111111111';

function query(table: string) {
  let op = 'select';
  let row: any = null;
  const filters: unknown[][] = [];
  let done = false;
  const result = () => {
    if (!done && op !== 'select') writes.push({ table, op, row, filters });
    done = true;
    if (table === 'leads' && op === 'select') return { data: [{ id: 'lead-1' }], error: null };
    if (table === 'campaign_leads' && op === 'update') return { data: [{ id: 'cl-1' }], error: null };
    return { data: null, error: null };
  };
  const chain: any = new Proxy(
    {},
    {
      get(_t, key: string) {
        if (key === 'then') return (ok: any, fail: any) => Promise.resolve(result()).then(ok, fail);
        if (['insert', 'update', 'upsert', 'delete'].includes(key)) return (value: any) => ((op = key), (row = value), chain);
        return (...args: unknown[]) => (filters.push([key, ...args]), chain);
      },
    }
  );
  return chain;
}
// the route's database client is swapped for the stand-in before the route is loaded
const fakeDb = { from: query, rpc: async () => ({ data: null, error: { message: 'no rpc here' } }) };
const adminModule = require.resolve('../lib/email/supabase/admin');
require.cache[adminModule] = { id: adminModule, filename: adminModule, loaded: true, exports: { createAdminClient: () => fakeDb } } as any;

const form = (body: string, extra: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...extra },
  body,
});
const req = (token: string, init?: RequestInit) => {
  const url = `https://sales.scalepods.tech/api/email/unsubscribe?token=${token}`;
  return Object.assign(new Request(url, init), { nextUrl: new URL(url) }) as any;
};
const token = (isTest?: boolean) =>
  generateUnsubscribeToken({ workspaceId: WS, email: 'lead@example.com', campaignId: 'camp-1', leadId: 'lead-1', isTest });
const blocked = () => writes.filter((w) => w.table === 'global_blocklist');
const stopped = () => writes.filter((w) => w.table === 'campaign_leads' && w.op === 'update');

async function main() {
  const { GET, POST } = require('../app/api/email/unsubscribe/route') as typeof import('../app/api/email/unsubscribe/route');

  // opening the link changes nothing (mail scanners open links)
  let html = await (await GET(req(token()))).text();
  assert.match(html, /Confirm Unsubscribe/);
  assert.match(html, /<form method="POST"/);
  assert.equal(writes.length, 0);
  console.log('ok opening the link shows the button and saves nothing');

  // pressing the button
  html = await (await POST(req(token(), form('action=confirm', { accept: 'text/html' })))).text();
  assert.match(html, /You&#39;ve been unsubscribed/);
  assert.equal(blocked()[0].row.value, 'lead@example.com');
  assert.equal(blocked()[0].row.workspace_id, WS);
  assert.equal(stopped()[0].row.status, 'unsubscribed');
  assert.equal(stopped()[0].row.next_send_at, null);
  console.log('ok the button blocklists the address and stops its campaigns');

  // Gmail's and Outlook's own Unsubscribe button
  writes.length = 0;
  const oneClick = await (await POST(req(token(), form('List-Unsubscribe=One-Click')))).json();
  assert.equal(oneClick.success, true);
  assert.equal(blocked()[0].row.reason, 'one_click_unsubscribe');
  console.log('ok one-click unsubscribe from the mail app does the same');

  // a test email: the same screens, nothing saved
  writes.length = 0;
  html = await (await GET(req(token(true)))).text();
  assert.match(html, /This came from a test email/);
  assert.match(html, /<form method="POST"/);
  html = await (await POST(req(token(true), form('action=confirm', { accept: 'text/html' })))).text();
  assert.match(html, /This was a test, so nobody was unsubscribed/);
  assert.doesNotMatch(html, /Re-subscribe/);
  assert.equal(writes.length, 0);
  console.log('ok a test email shows the same screens and saves nothing');

  const bad = await GET(req(`${token()}x`));
  assert.equal(bad.status, 400);
  assert.equal(writes.length, 0);
  console.log('ok a changed link is refused');
}

main().then(
  () => console.log('\nunsubscribe route checks passed'),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
